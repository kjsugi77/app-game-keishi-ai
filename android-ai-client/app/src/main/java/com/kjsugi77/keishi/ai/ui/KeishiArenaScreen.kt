package com.kjsugi77.keishi.ai.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.Popup
import com.kjsugi77.keishi.ai.engine.AiProfile
import com.kjsugi77.keishi.ai.engine.PieceColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * 形四 AI 参加クライアント メイン画面
 *
 * common-app-spec 準拠:
 * - タイトル右側に［設定］［説明書］ボタン（［設定］は参加前から常時表示しダイアログで設定）
 * - トップ画面は常時固定レイアウト（参加／切断を切り替えても盤面位置が上下に動かない）
 * - トースト/alert/confirm 不使用（専用ステータスバー表示）
 * - 余白タップでキーボード自動収納、タップ時自動クリア＆未変更時復元
 * - 切断・消去は1秒長押し＋ボタン上部（Popupオーバーレイで枠外も確実に表示）進捗アニメーション
 */
@Composable
fun KeishiArenaScreen(controller: ArenaController) {
    val ui by controller.state.collectAsState()
    val focusManager = LocalFocusManager.current
    var showSettings by remember { mutableStateOf(false) }
    var showGuide by remember { mutableStateOf(false) }

    val isConnected = ui.connectionState != ConnectionState.DISCONNECTED
    val hasValidUrl = ui.arenaUrl.trim().startsWith("http://") || ui.arenaUrl.trim().startsWith("https://")

    Surface(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFFF8FAFC))
            .statusBarsPadding()
            .navigationBarsPadding()
            .pointerInput(Unit) {
                detectTapGestures(onTap = { focusManager.clearFocus() })
            },
        color = Color(0xFFF8FAFC)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            // 1. ヘッダー（タイトル ＋ 状態バッジ ＋ 常時表示の［設定］［説明書］）
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = "形四 AI 参加",
                        fontSize = 17.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF0F172A)
                    )
                    StatusPill(ui.connectionState)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(
                        onClick = { showSettings = true },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                        modifier = Modifier.height(34.dp).widthIn(min = 54.dp)
                    ) {
                        Text("設定", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    OutlinedButton(
                        onClick = { showGuide = true },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                        modifier = Modifier.height(34.dp).widthIn(min = 58.dp)
                    ) {
                        Text("説明書", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }

            // 2. 常時固定の 1行サマリーバー（参加/切断で高さが変わらず盤面位置が一切動かない）
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(46.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color.White)
                    .border(1.dp, Color(0xFFCBD5E1), RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                val urlBadgeBg = if (hasValidUrl) Color(0xFFDCFCE7) else Color(0xFFFEE2E2)
                val urlBadgeFg = if (hasValidUrl) Color(0xFF166534) else Color(0xFF991B1B)
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(5.dp))
                        .background(urlBadgeBg)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = if (hasValidUrl) "URL済" else "URL未設定",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = urlBadgeFg
                    )
                }

                Text(
                    text = "${ui.aiName} [${ui.selectedProfile.shortLabel}]",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFF0F172A),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )

                if (!isConnected) {
                    Button(
                        onClick = {
                            focusManager.clearFocus()
                            controller.connectAndRegister()
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1D4ED8)),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                        modifier = Modifier.height(34.dp).widthIn(min = 96.dp)
                    ) {
                        Text("対局場へ参加", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                } else {
                    LongPressActionButton(
                        label = "切断",
                        holdMillis = 1000L,
                        isDanger = true,
                        onConfirmed = controller::disconnect
                    )
                }
            }

            // 3. ステータスバー（高さ安定・トースト不使用の専用領域）
            val statusBg = if (ui.isStatusError) Color(0xFFFEE2E2) else Color(0xFFDBEAFE)
            val statusFg = if (ui.isStatusError) Color(0xFF991B1B) else Color(0xFF1E3A8A)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 34.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(statusBg)
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = ui.statusMessage,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = statusFg,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                if (ui.match != null) {
                    Text(
                        text = "${ui.match!!.ply}/${ui.match!!.maxPly}手",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = statusFg,
                        modifier = Modifier.padding(start = 8.dp)
                    )
                }
            }

            // 4. ライブ対局ビュー（対戦者バー ＋ 5×5盤面 ＋ 形勢評価1行）
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color.White)
                    .border(1.dp, Color(0xFFCBD5E1), RoundedCornerShape(10.dp))
                    .padding(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                val m = ui.match
                Row(
                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    PlayerTag(
                        name = m?.blackName ?: "先攻 (黒)",
                        isBlack = true,
                        isActive = m != null && m.status == "playing" && m.turn == PieceColor.BLACK,
                        isWinner = m?.winner == PieceColor.BLACK,
                        isMe = ui.myColor == PieceColor.BLACK,
                        modifier = Modifier.weight(1f)
                    )
                    Text("VS", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF64748B))
                    PlayerTag(
                        name = m?.whiteName ?: "後攻 (白)",
                        isBlack = false,
                        isActive = m != null && m.status == "playing" && m.turn == PieceColor.WHITE,
                        isWinner = m?.winner == PieceColor.WHITE,
                        isMe = ui.myColor == PieceColor.WHITE,
                        modifier = Modifier.weight(1f)
                    )
                }

                KeishiBoardCanvas(
                    match = m,
                    pendingHumanTask = ui.pendingHumanTask,
                    selectedPiece = ui.selectedHumanPiece,
                    onCellTap = controller::onBoardCellTap,
                    modifier = Modifier.widthIn(max = 280.dp).fillMaxWidth(0.86f)
                )

                // 盤下の評価1行（常に高さを確保してレイアウトを安定）
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 6.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xFFF1F5F9))
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = ui.lastEvalSummary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF334155),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            // 5. 通信・審判ログ枠（時刻・種別・#手数の左位置を固定幅で整列）
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color.White)
                    .border(1.dp, Color(0xFFCBD5E1), RoundedCornerShape(10.dp))
                    .padding(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "通信・審判ログ (${ui.logs.size})",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF475569)
                    )
                    LongPressActionButton(
                        label = "消去",
                        holdMillis = 1000L,
                        isDanger = false,
                        enabled = ui.logs.isNotEmpty(),
                        onConfirmed = controller::clearLogs
                    )
                }
                HorizontalDivider(color = Color(0xFFE2E8F0))
                if (ui.logs.isEmpty()) {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("「対局場へ参加」または設定の「接続テスト」でログが表示されます", fontSize = 11.sp, color = Color(0xFF94A3B8))
                    }
                } else {
                    LazyColumn(modifier = Modifier.fillMaxSize().padding(top = 4.dp)) {
                        items(ui.logs) { log ->
                            val tagColor = when (log.tag) {
                                "ERR" -> Color(0xFFDC2626)
                                "AI" -> Color(0xFF15803D)
                                "TEST" -> Color(0xFF7C3AED)
                                else -> Color(0xFF1D4ED8)
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                                verticalAlignment = Alignment.Top,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Text(
                                    text = log.time,
                                    fontSize = 10.sp,
                                    fontFamily = FontFamily.Monospace,
                                    color = Color(0xFF64748B),
                                    modifier = Modifier.width(54.dp)
                                )
                                Text(
                                    text = log.tag,
                                    fontSize = 10.sp,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                    color = tagColor,
                                    modifier = Modifier.width(30.dp)
                                )
                                Text(
                                    text = log.plyLabel,
                                    fontSize = 10.sp,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                    color = Color(0xFF475569),
                                    textAlign = TextAlign.End,
                                    modifier = Modifier.width(26.dp)
                                )
                                Text(
                                    text = log.text,
                                    fontSize = 11.sp,
                                    color = Color(0xFF0F172A),
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showSettings) {
        SettingsDialog(
            ui = ui,
            isConnected = isConnected,
            onUrlChange = controller::updateArenaUrl,
            onNameChange = controller::updateAiName,
            onAuthorChange = controller::updateAuthorName,
            onProfileSelect = controller::selectProfile,
            onConnectionTest = {
                focusManager.clearFocus()
                controller.runConnectionTest()
            },
            onClose = {
                focusManager.clearFocus()
                showSettings = false
            }
        )
    }

    if (showGuide) {
        GuideDialog(onClose = { showGuide = false })
    }
}

/**
 * 設定モーダルダイアログ（参加前から開いて入力・接続テスト可能／最下部に幅広「閉じる」）
 */
@Composable
private fun SettingsDialog(
    ui: ArenaUiState,
    isConnected: Boolean,
    onUrlChange: (String) -> Unit,
    onNameChange: (String) -> Unit,
    onAuthorChange: (String) -> Unit,
    onProfileSelect: (AiProfile) -> Unit,
    onConnectionTest: () -> Unit,
    onClose: () -> Unit
) {
    val focusManager = LocalFocusManager.current

    Dialog(onDismissRequest = onClose) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(Color.White)
                .pointerInput(Unit) {
                    detectTapGestures(onTap = { focusManager.clearFocus() })
                }
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("参加・AI 設定", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))

            if (isConnected) {
                Text(
                    text = "※対局場へ接続中は URL・AI名・作者名を変更できません（切断後に変更できます）。",
                    fontSize = 11.sp,
                    color = Color(0xFF64748B)
                )
            }

            OutlinedTextField(
                value = ui.arenaUrl,
                onValueChange = onUrlChange,
                label = { Text("対局場 接続URL", fontSize = 11.sp) },
                singleLine = true,
                enabled = !isConnected,
                modifier = Modifier.fillMaxWidth()
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                AutoClearTextField(
                    value = ui.aiName,
                    onValueChange = onNameChange,
                    label = "AI名",
                    enabled = !isConnected,
                    modifier = Modifier.weight(1.2f)
                )
                AutoClearTextField(
                    value = ui.authorName,
                    onValueChange = onAuthorChange,
                    label = "作者名",
                    enabled = !isConnected,
                    modifier = Modifier.weight(1f)
                )
            }

            Text("AIモード", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
            val profileRows = listOf(
                listOf(AiProfile.SUPER_ULTRA, AiProfile.ULTRA, AiProfile.NORMAL),
                listOf(AiProfile.RANDOM, AiProfile.HUMAN)
            )
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                profileRows.forEach { rowProfiles ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        rowProfiles.forEach { profile ->
                            val selected = ui.selectedProfile == profile
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(34.dp)
                                    .clip(RoundedCornerShape(7.dp))
                                    .background(if (selected) Color(0xFF1D4ED8) else Color(0xFFF1F5F9))
                                    .border(1.dp, if (selected) Color(0xFF1D4ED8) else Color(0xFFCBD5E1), RoundedCornerShape(7.dp))
                                    .clickable { onProfileSelect(profile) },
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = profile.shortLabel,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (selected) Color.White else Color(0xFF334155),
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                OutlinedButton(
                    onClick = onConnectionTest,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 0.dp),
                    modifier = Modifier.height(36.dp)
                ) {
                    Text("接続テスト", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }

            if (ui.connectionTestMessage.isNotBlank()) {
                val bg = if (ui.isConnectionTestError) Color(0xFFFEE2E2) else Color(0xFFDCFCE7)
                val fg = if (ui.isConnectionTestError) Color(0xFF991B1B) else Color(0xFF166534)
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(7.dp))
                        .background(bg)
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = ui.connectionTestMessage,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = fg
                    )
                }
            }

            Spacer(modifier = Modifier.height(2.dp))
            Button(
                onClick = onClose,
                modifier = Modifier.fillMaxWidth().height(42.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF334155))
            ) {
                Text("閉じる", fontSize = 14.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

/**
 * タップ時自動クリア＆未変更離脱時に元の値を自動復元するテキスト欄（common-app-spec）
 */
@Composable
private fun AutoClearTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    enabled: Boolean,
    modifier: Modifier = Modifier
) {
    var savedValue by remember { mutableStateOf(value) }
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label, fontSize = 11.sp) },
        singleLine = true,
        enabled = enabled,
        modifier = modifier.onFocusChanged { focusState ->
            if (focusState.isFocused) {
                savedValue = value
                if (value.isNotEmpty()) onValueChange("")
            } else {
                if (value.isBlank() && savedValue.isNotBlank()) {
                    onValueChange(savedValue)
                }
            }
        }
    )
}

/**
 * 誤操作防止の長押し確定ボタン（Popupオーバーレイにより親枠のclipに影響されずボタン上部へ進捗表示）
 */
@Composable
private fun LongPressActionButton(
    label: String,
    holdMillis: Long,
    isDanger: Boolean,
    enabled: Boolean = true,
    onConfirmed: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    var holding by remember { mutableStateOf(false) }
    var progress by remember { mutableFloatStateOf(0f) }

    Box(contentAlignment = Alignment.Center) {
        if (holding) {
            val yOffsetPx = with(density) { (-46).dp.roundToPx() }
            Popup(
                alignment = Alignment.TopCenter,
                offset = IntOffset(0, yOffsetPx)
            ) {
                Column(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xFF0F172A))
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    val remain = ((1f - progress) * (holdMillis / 1000f)).coerceAtLeast(0f)
                    Text("長押し中 ${"%.1f".format(remain)}秒", color = Color.White, fontSize = 10.sp)
                    LinearProgressIndicator(
                        progress = { progress },
                        modifier = Modifier.width(88.dp).height(4.dp).padding(top = 2.dp),
                        color = if (isDanger) Color(0xFFF87171) else Color(0xFF60A5FA),
                        trackColor = Color(0xFF334155)
                    )
                }
            }
        }

        val borderCol = if (!enabled) Color(0xFFCBD5E1) else if (isDanger) Color(0xFFFCA5A5) else Color(0xFF94A3B8)
        val textCol = if (!enabled) Color(0xFF94A3B8) else if (isDanger) Color(0xFFDC2626) else Color(0xFF334155)

        Box(
            modifier = Modifier
                .height(34.dp)
                .widthIn(min = 56.dp)
                .clip(RoundedCornerShape(7.dp))
                .background(if (holding) Color(0xFFFEF2F2) else Color.White)
                .border(1.dp, borderCol, RoundedCornerShape(7.dp))
                .pointerInput(enabled, holdMillis) {
                    if (!enabled) return@pointerInput
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        holding = true
                        progress = 0f
                        val job = scope.launch {
                            val start = System.currentTimeMillis()
                            while (true) {
                                val elapsed = System.currentTimeMillis() - start
                                progress = (elapsed.toFloat() / holdMillis).coerceIn(0f, 1f)
                                if (elapsed >= holdMillis) {
                                    holding = false
                                    progress = 0f
                                    onConfirmed()
                                    break
                                }
                                delay(30L)
                            }
                        }
                        waitForUpOrCancellation()
                        job.cancel()
                        holding = false
                        progress = 0f
                    }
                }
                .padding(horizontal = 10.dp),
            contentAlignment = Alignment.Center
        ) {
            Text(label, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = textCol)
        }
    }
}

@Composable
private fun StatusPill(state: ConnectionState) {
    val (bg, fg) = when (state) {
        ConnectionState.DISCONNECTED -> Color(0xFFE2E8F0) to Color(0xFF475569)
        ConnectionState.CONNECTING -> Color(0xFFFEF3C7) to Color(0xFF92400E)
        ConnectionState.WAITING -> Color(0xFFDCFCE7) to Color(0xFF166534)
        ConnectionState.IN_MATCH -> Color(0xFFDBEAFE) to Color(0xFF1D4ED8)
    }
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .padding(horizontal = 8.dp, vertical = 2.dp)
    ) {
        Text(state.label, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = fg)
    }
}

@Composable
private fun PlayerTag(
    name: String,
    isBlack: Boolean,
    isActive: Boolean,
    isWinner: Boolean,
    isMe: Boolean,
    modifier: Modifier = Modifier
) {
    val borderCol = when {
        isWinner -> Color(0xFF16A34A)
        isActive -> Color(0xFFF59E0B)
        else -> Color(0xFFE2E8F0)
    }
    val bgCol = when {
        isWinner -> Color(0xFFDCFCE7)
        isActive -> Color(0xFFFFFBEB)
        else -> Color(0xFFF8FAFC)
    }
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(bgCol)
            .border(1.5.dp, borderCol, RoundedCornerShape(8.dp))
            .padding(horizontal = 6.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Box(
            modifier = Modifier
                .size(14.dp)
                .clip(CircleShape)
                .background(if (isBlack) Color(0xFF0F172A) else Color.White)
                .border(1.5.dp, if (isBlack) Color(0xFF0F172A) else Color(0xFF1D4ED8), CircleShape)
        )
        Text(
            text = if (isMe) "$name (自分)" else name,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = Color(0xFF0F172A),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/**
 * タブ切替式説明書ダイアログ（最下部に幅広「閉じる」ボタン）
 */
@Composable
private fun GuideDialog(onClose: () -> Unit) {
    var tab by remember { mutableIntStateOf(0) }
    val tabs = listOf("1. 参加手順", "2. AIモード", "3. 盤面説明")

    Dialog(onDismissRequest = onClose) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(Color.White)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("形四 AI 参加 説明書", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                tabs.forEachIndexed { idx, title ->
                    val active = tab == idx
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(34.dp)
                            .clip(RoundedCornerShape(7.dp))
                            .background(if (active) Color(0xFF1D4ED8) else Color(0xFFF1F5F9))
                            .clickable { tab = idx },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(title, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = if (active) Color.White else Color(0xFF334155))
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 170.dp, max = 280.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                when (tab) {
                    0 -> {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFFF1F5F9))
                                .padding(8.dp),
                            horizontalArrangement = Arrangement.SpaceEvenly,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("①設定", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            Text("→", fontSize = 11.sp)
                            Text("②参加ボタン", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            Text("→", fontSize = 11.sp)
                            Text("③シートで開始", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        GuideBullet("・対局場 接続URL：", "「設定」から、スプレッドシート側で公開した対局場の URL を入力します。")
                        GuideBullet("・接続テスト：", "「設定」内の接続テストを押すと、対局場と通信できるか事前に確認できます。")
                        GuideBullet("・対局場へ参加：", "押すとスプレッドシートの「1. 参加者一覧」へ自動登録され、待機状態になります。")
                        GuideBullet("・切断：", "参加を終了するときは「切断」を1秒長押しして確定します。")
                    }
                    1 -> {
                        GuideBullet("・超超むずAI：", "次世代ビットボード探索＋脅威延長＋禁手読み＋SKR評価で Quadivex や WebKC へ挑む最強モードです。")
                        GuideBullet("・超むずAI：", "50正方形ビットボードと反復深化PVS探索で全力思考します。")
                        GuideBullet("・ふつうAI：", "適度な読みとバランスで自然な手を指します。")
                        GuideBullet("・ランダムAI：", "ルールに合う手からランダムに選択します（動作確認用）。")
                        GuideBullet("・人間操作：", "自分の手番で盤面を直接タップして手動で着手できます。")
                    }
                    else -> {
                        GuideBullet("・盤面の見方：", "スプレッドシート上で進行している最新の局面を表示しています。")
                        GuideBullet("・配置フェーズ：", "人間操作の場合は、空いているマスをタップするとその位置にコマを配置します。")
                        GuideBullet("・移動フェーズ：", "人間操作の場合は、自分のコマをタップ後、青丸で表示される移動先（周囲8方向）をタップします。")
                    }
                }
            }

            Button(
                onClick = onClose,
                modifier = Modifier.fillMaxWidth().height(42.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF334155))
            ) {
                Text("閉じる", fontSize = 14.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun GuideBullet(prefix: String, body: String) {
    Row(modifier = Modifier.fillMaxWidth()) {
        Text(prefix, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))
        Text(body, fontSize = 12.sp, color = Color(0xFF334155), modifier = Modifier.weight(1f))
    }
}
