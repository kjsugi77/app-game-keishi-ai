package com.kjsugi77.keishi.ai.ui

import android.content.Context
import com.kjsugi77.keishi.ai.BuildConfig
import com.kjsugi77.keishi.ai.engine.AiProfile
import com.kjsugi77.keishi.ai.engine.Coord
import com.kjsugi77.keishi.ai.engine.KeishiAiEngine
import com.kjsugi77.keishi.ai.engine.KeishiMove
import com.kjsugi77.keishi.ai.engine.MatchSnapshot
import com.kjsugi77.keishi.ai.engine.MoveChoice
import com.kjsugi77.keishi.ai.engine.PieceColor
import com.kjsugi77.keishi.ai.engine.ThinkTask
import com.kjsugi77.keishi.ai.network.ArenaApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

data class LogEntry(
    val time: String,
    val tag: String, // "NET", "AI", "TEST", "ERR", "SYS"
    val plyLabel: String = "",
    val text: String
)

enum class ConnectionState(val label: String) {
    DISCONNECTED("未接続"),
    CONNECTING("接続中..."),
    WAITING("待機中"),
    IN_MATCH("対局中")
}

data class ArenaUiState(
    val arenaUrl: String = "",
    val aiName: String = "AndroidKeishiAI",
    val authorName: String = "Player",
    val selectedProfile: AiProfile = AiProfile.SUPER_ULTRA,
    val clientId: String = "",
    val connectionState: ConnectionState = ConnectionState.DISCONNECTED,
    val statusMessage: String = "「設定」で接続先を確認し、「対局場へ参加」を押してください",
    val isStatusError: Boolean = false,
    val connectionTestMessage: String = "",
    val isConnectionTestError: Boolean = false,
    val myColor: PieceColor? = null,
    val match: MatchSnapshot? = null,
    val pendingHumanTask: ThinkTask? = null,
    val selectedHumanPiece: Coord? = null,
    val isThinking: Boolean = false,
    val lastEvalSummary: String = "形勢：対局開始前（＋が自分有利・－が相手有利）",
    val logs: List<LogEntry> = emptyList()
)

/**
 * 接続・ポーリング・自動思考・人間操作・ログ管理を担うステートコントローラ
 */
class ArenaController(context: Context) {

    private val prefs = context.getSharedPreferences("keishi_ai_client_prefs", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val api = ArenaApiClient()
    private val engine = KeishiAiEngine()
    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    private var pollJob: Job? = null
    private var lastSubmittedKey: String? = null
    private var lastLoggedPlyKey: String? = null

    private val _state = MutableStateFlow(loadInitialState())
    val state: StateFlow<ArenaUiState> = _state.asStateFlow()

    private fun loadInitialState(): ArenaUiState {
        val savedClientId = prefs.getString("client_id", null) ?: run {
            val generated = "and-" + UUID.randomUUID().toString().take(8)
            prefs.edit().putString("client_id", generated).apply()
            generated
        }
        val defaultName = "AndroidAI-" + savedClientId.takeLast(4).uppercase(Locale.US)
        val savedUrl = prefs.getString("arena_url", null)?.trim().orEmpty()
        val initialUrl = savedUrl.ifEmpty { BuildConfig.DEFAULT_ARENA_URL }
        return ArenaUiState(
            arenaUrl = initialUrl,
            aiName = prefs.getString("ai_name", defaultName)?.takeIf { it.isNotBlank() } ?: defaultName,
            authorName = prefs.getString("author_name", "Player") ?: "Player",
            selectedProfile = AiProfile.fromWire(prefs.getString("ai_profile", AiProfile.SUPER_ULTRA.wireId)),
            clientId = savedClientId
        )
    }

    private fun savePrefs(s: ArenaUiState) {
        prefs.edit()
            .putString("arena_url", s.arenaUrl.trim())
            .putString("ai_name", s.aiName.trim())
            .putString("author_name", s.authorName.trim())
            .putString("ai_profile", s.selectedProfile.wireId)
            .apply()
    }

    private fun addLog(tag: String, text: String, ply: Int? = null) {
        val plyLabel = if (ply != null) "#${"%02d".format(ply)}" else ""
        val entry = LogEntry(timeFmt.format(Date()), tag, plyLabel, text)
        _state.update { cur ->
            val updated = (listOf(entry) + cur.logs).take(60)
            cur.copy(logs = updated)
        }
    }

    fun updateArenaUrl(url: String) {
        _state.update { it.copy(arenaUrl = url) }
        savePrefs(_state.value)
    }

    fun updateAiName(name: String) {
        _state.update { it.copy(aiName = name) }
        savePrefs(_state.value)
    }

    fun updateAuthorName(author: String) {
        _state.update { it.copy(authorName = author) }
        savePrefs(_state.value)
    }

    fun selectProfile(profile: AiProfile) {
        _state.update { it.copy(selectedProfile = profile, selectedHumanPiece = null) }
        savePrefs(_state.value)
        addLog("SYS", "エンジン切替: ${profile.labelJa}")
    }

    fun clearLogs() {
        _state.update { it.copy(logs = emptyList(), statusMessage = "通信・審判ログを消去しました", isStatusError = false) }
    }

    /**
     * オンライン接続テスト：対局場 GAS へ ping を送り、OK／失敗と完了を明確に通知
     */
    fun runConnectionTest() {
        val url = _state.value.arenaUrl.trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            val msg = "接続テスト失敗：有効な「対局場 接続URL」を入力してください"
            _state.update {
                it.copy(
                    statusMessage = msg,
                    isStatusError = true,
                    connectionTestMessage = msg,
                    isConnectionTestError = true
                )
            }
            return
        }
        addLog("TEST", "接続テストを開始しました...")
        _state.update {
            it.copy(
                statusMessage = "接続テストを実行中...",
                isStatusError = false,
                connectionTestMessage = "接続テストを実行中...",
                isConnectionTestError = false
            )
        }
        scope.launch {
            val res = withContext(Dispatchers.IO) { api.ping(url) }
            if (res.ok) {
                val doneMsg = "✅ 接続テスト完了：OK（応答 ${res.elapsedMs}ms・参加できます）"
                addLog("TEST", doneMsg)
                _state.update {
                    it.copy(
                        statusMessage = doneMsg,
                        isStatusError = false,
                        connectionTestMessage = doneMsg,
                        isConnectionTestError = false
                    )
                }
            } else {
                val failMsg = "❌ 接続テスト完了：失敗（${res.error}）"
                addLog("ERR", failMsg)
                _state.update {
                    it.copy(
                        statusMessage = failMsg,
                        isStatusError = true,
                        connectionTestMessage = failMsg,
                        isConnectionTestError = true
                    )
                }
            }
        }
    }

    fun connectAndRegister() {
        val s = _state.value
        val url = s.arenaUrl.trim()
        val name = s.aiName.trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            _state.update { it.copy(statusMessage = "有効な「対局場 接続URL」を入力してください", isStatusError = true) }
            return
        }
        if (name.isEmpty()) {
            _state.update { it.copy(statusMessage = "AI名を入力してください", isStatusError = true) }
            return
        }

        savePrefs(s)
        pollJob?.cancel()
        lastSubmittedKey = null
        lastLoggedPlyKey = null

        _state.update {
            it.copy(
                connectionState = ConnectionState.CONNECTING,
                statusMessage = "形四 AI 対局場へ参加登録中...",
                isStatusError = false
            )
        }
        addLog("NET", "参加登録送信 -> $name (${s.selectedProfile.shortLabel})")

        scope.launch {
            val res = withContext(Dispatchers.IO) {
                api.register(
                    arenaUrl = url,
                    clientId = s.clientId,
                    name = name,
                    author = s.authorName.trim(),
                    version = "1.0.0",
                    profile = s.selectedProfile
                )
            }
            if (!res.ok) {
                addLog("ERR", "登録失敗 (${res.elapsedMs}ms): ${res.error}")
                _state.update {
                    it.copy(
                        connectionState = ConnectionState.DISCONNECTED,
                        statusMessage = "接続失敗: ${res.error}",
                        isStatusError = true
                    )
                }
                return@launch
            }

            addLog("NET", "参加登録OK (ID=${res.participantId ?: s.clientId}, ${res.elapsedMs}ms)")
            _state.update {
                it.copy(
                    connectionState = ConnectionState.WAITING,
                    statusMessage = "参加登録完了！スプレッドシートからの対局開始を待機中...",
                    isStatusError = false
                )
            }
            startPollingLoop(url, s.clientId)
        }
    }

    fun disconnect() {
        pollJob?.cancel()
        pollJob = null
        val s = _state.value
        val url = s.arenaUrl.trim()
        _state.update {
            it.copy(
                connectionState = ConnectionState.DISCONNECTED,
                pendingHumanTask = null,
                selectedHumanPiece = null,
                isThinking = false,
                statusMessage = "形四 AI 対局場から切断しました",
                isStatusError = false
            )
        }
        addLog("NET", "切断リクエスト送信")
        if (url.startsWith("http")) {
            scope.launch(Dispatchers.IO) {
                api.unregister(url, s.clientId)
            }
        }
    }

    private fun startPollingLoop(url: String, clientId: String) {
        pollJob?.cancel()
        pollJob = scope.launch {
            var consecutiveErrors = 0
            while (isActive) {
                try {
                    val poll = withContext(Dispatchers.IO) { api.poll(url, clientId) }
                    if (!isActive) break

                    if (!poll.ok) {
                        consecutiveErrors++
                        addLog("ERR", "ポーリングエラー(${consecutiveErrors}回): ${poll.error}")
                        _state.update {
                            it.copy(
                                statusMessage = "通信リトライ中 (${consecutiveErrors}回): ${poll.error}",
                                isStatusError = true
                            )
                        }
                        delay(if (consecutiveErrors >= 3) 4000L else 2000L)
                        continue
                    }

                    // 一時エラーから復帰した際は再登録を送ってシート側の待機状態を確実に復元
                    if (consecutiveErrors >= 3) {
                        val cur = _state.value
                        withContext(Dispatchers.IO) {
                            api.register(url, clientId, cur.aiName.trim(), cur.authorName.trim(), "1.0.0", cur.selectedProfile)
                        }
                        addLog("NET", "通信復帰：待機ステータスを再同期しました")
                    }
                    consecutiveErrors = 0

                    val m = poll.match
                    val isPlayingMyMatch = m != null && m.status == "playing" && poll.myColor != null
                    val newConnState = if (isPlayingMyMatch) {
                        ConnectionState.IN_MATCH
                    } else {
                        ConnectionState.WAITING
                    }

                    // 盤面進行ログの重複抑止記録
                    if (m != null && m.lastMove != null) {
                        val plyKey = "${m.matchId}:${m.lastMove.ply}"
                        if (plyKey != lastLoggedPlyKey) {
                            lastLoggedPlyKey = plyKey
                            val side = if (m.lastMove.color == PieceColor.BLACK) "●黒" else "○白"
                            addLog("NET", "$side ${m.lastMove.move.formatCompact()}", ply = m.lastMove.ply)
                        }
                    }

                    val statusText = when {
                        m == null -> "待機中（スプレッドシートで対局開始すると自動参加）"
                        m.status == "finished" -> {
                            val winTxt = when (m.winner) {
                                PieceColor.BLACK -> "●黒(${m.blackName}) 勝利"
                                PieceColor.WHITE -> "○白(${m.whiteName}) 勝利"
                                null -> "引き分け"
                            }
                            "決着: $winTxt [${m.reason ?: ""}]（次の対局を待機中）"
                        }
                        m.status == "interrupted" -> "対局が中断されました（次の対局を待機中）"
                        poll.isMyTurn && _state.value.selectedProfile == AiProfile.HUMAN -> "あなたの手番です！盤面をタップして着手してください"
                        poll.isMyTurn -> "自分の手番です — AI思考中..."
                        poll.myColor != null -> "相手の手番を待機中 (${m.ply}手目)..."
                        else -> "観戦中 (#${m.matchId}・${m.ply}手目)"
                    }

                    val task = poll.pendingTask
                    val taskKey = task?.let { "${it.matchId}:${it.ply}" }
                    val shouldHandleTurn = poll.isMyTurn && task != null && taskKey != lastSubmittedKey

                    _state.update { cur ->
                        cur.copy(
                            connectionState = newConnState,
                            myColor = poll.myColor,
                            match = m,
                            pendingHumanTask = if (shouldHandleTurn && cur.selectedProfile == AiProfile.HUMAN) task else null,
                            statusMessage = statusText,
                            isStatusError = false
                        )
                    }

                    if (shouldHandleTurn && _state.value.selectedProfile != AiProfile.HUMAN) {
                        lastSubmittedKey = taskKey
                        executeAiTurn(url, clientId, task!!, _state.value.selectedProfile)
                        delay(450L)
                    } else {
                        // 対局中は 1.2秒、待機中・終局後は 3.0秒間隔にして GAS 負荷とロック競合を抑止
                        delay(if (isPlayingMyMatch) 1200L else 3000L)
                    }
                } catch (ce: CancellationException) {
                    throw ce
                } catch (e: Exception) {
                    consecutiveErrors++
                    addLog("ERR", "ループ例外(継続): ${e.message ?: e.javaClass.simpleName}")
                    delay(2500L)
                }
            }
        }
    }

    private fun formatEvalSummary(choice: MoveChoice, profile: AiProfile): String {
        if (profile == AiProfile.RANDOM) return "形勢：評価なし（ランダム選択）"
        if (profile == AiProfile.HUMAN) return "形勢：評価なし（人間操作）"
        val sc = choice.score
        val signed = if (sc > 0) "+$sc" else "$sc"
        return when {
            sc >= 90000 -> "形勢：自分の勝ち読み切り（評価 $signed・＋が自分有利）"
            sc <= -90000 -> "形勢：相手の勝ち読み切り（評価 $signed・－が相手有利）"
            sc >= 80 -> "形勢：自分有利（評価 $signed・＋が自分有利／－が相手有利）"
            sc >= 20 -> "形勢：自分やや有利（評価 $signed・＋が自分有利／－が相手有利）"
            sc <= -80 -> "形勢：相手有利（評価 $signed・＋が自分有利／－が相手有利）"
            sc <= -20 -> "形勢：相手やや有利（評価 $signed・＋が自分有利／－が相手有利）"
            else -> "形勢：互角（評価 $signed・＋が自分有利／－が相手有利）"
        }
    }

    private suspend fun executeAiTurn(url: String, clientId: String, task: ThinkTask, profile: AiProfile) {
        _state.update { it.copy(isThinking = true) }
        val choice = try {
            withContext(Dispatchers.Default) { engine.chooseMove(task, profile) }
        } catch (e: Exception) {
            addLog("ERR", "AI思考エラー: ${e.message}")
            _state.update { it.copy(isThinking = false, statusMessage = "AI思考エラー: ${e.message}", isStatusError = true) }
            return
        }

        val evalLine = formatEvalSummary(choice, profile)
        addLog("AI", "${choice.move.formatCompact()} (${choice.thinkMs}ms) ${choice.comment}", ply = task.ply)
        _state.update { it.copy(isThinking = false, lastEvalSummary = evalLine) }

        submitMoveInternal(url, clientId, task.matchId, task.ply, choice)
    }

    /**
     * 人間操作モード用：盤面タップで配置または移動を実行
     */
    fun onBoardCellTap(coord: Coord) {
        val s = _state.value
        val task = s.pendingHumanTask ?: return
        if (s.selectedProfile != AiProfile.HUMAN) return

        if (task.phase == "place") {
            val move = KeishiMove.Place(coord)
            if (!KeishiAiEngine.isLegalMove(task, move)) {
                _state.update { it.copy(statusMessage = "そのマスには配置できません", isStatusError = true) }
                return
            }
            submitHumanMove(task, move)
            return
        }

        // move phase
        val selected = s.selectedHumanPiece
        if (task.board[coord.row][coord.col] == task.turn) {
            _state.update {
                it.copy(
                    selectedHumanPiece = if (selected == coord) null else coord,
                    statusMessage = "移動先の空きマス（周囲8方向）をタップしてください",
                    isStatusError = false
                )
            }
            return
        }

        if (selected != null) {
            val move = KeishiMove.Slide(selected, coord)
            if (!KeishiAiEngine.isLegalMove(task, move)) {
                _state.update { it.copy(statusMessage = "移動不可（周囲8方向の空きマス・戻し禁止を確認）", isStatusError = true) }
                return
            }
            submitHumanMove(task, move)
        }
    }

    private fun submitHumanMove(task: ThinkTask, move: KeishiMove) {
        val s = _state.value
        val url = s.arenaUrl.trim()
        lastSubmittedKey = "${task.matchId}:${task.ply}"
        _state.update { it.copy(pendingHumanTask = null, selectedHumanPiece = null, statusMessage = "着手を送信中...") }
        val choice = MoveChoice(move = move, thinkMs = 0L, comment = "人間")
        addLog("AI", "人間 ${move.formatCompact()}", ply = task.ply)
        _state.update { it.copy(lastEvalSummary = "形勢：評価なし（人間）") }
        scope.launch {
            submitMoveInternal(url, s.clientId, task.matchId, task.ply, choice)
        }
    }

    private suspend fun submitMoveInternal(
        url: String,
        clientId: String,
        matchId: String,
        ply: Int,
        choice: MoveChoice
    ) {
        val res = withContext(Dispatchers.IO) {
            api.submitMove(url, clientId, matchId, ply, choice)
        }
        if (!res.ok) {
            addLog("ERR", "着手送信エラー (${res.elapsedMs}ms): ${res.error}")
            _state.update { it.copy(statusMessage = "着手送信失敗: ${res.error}", isStatusError = true) }
            return
        }
        if (!res.accepted) {
            // 一時停止中などでサーバー側が保留した場合は、再開後に同じ手番を再送できるようキーをクリアし盤面をサーバーへ同期
            lastSubmittedKey = null
            addLog("NET", "一時停止中のため着手保留（再開待機）")
        } else {
            addLog("NET", "着手受理 (${res.elapsedMs}ms)")
        }
        if (res.match != null) {
            _state.update { it.copy(match = res.match, isStatusError = false) }
        }
    }

    fun destroy() {
        pollJob?.cancel()
        scope.cancel()
    }
}
