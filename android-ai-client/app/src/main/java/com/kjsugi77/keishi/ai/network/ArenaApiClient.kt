package com.kjsugi77.keishi.ai.network

import com.kjsugi77.keishi.ai.engine.AiProfile
import com.kjsugi77.keishi.ai.engine.Coord
import com.kjsugi77.keishi.ai.engine.KeishiMove
import com.kjsugi77.keishi.ai.engine.LiveMoveRecord
import com.kjsugi77.keishi.ai.engine.MatchSnapshot
import com.kjsugi77.keishi.ai.engine.MoveChoice
import com.kjsugi77.keishi.ai.engine.MovePair
import com.kjsugi77.keishi.ai.engine.PieceColor
import com.kjsugi77.keishi.ai.engine.ThinkTask
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

data class PingResponse(
    val ok: Boolean,
    val service: String?,
    val protocolVersion: String?,
    val error: String?,
    val elapsedMs: Long
)

data class RegisterResponse(
    val ok: Boolean,
    val participantId: String?,
    val error: String?,
    val elapsedMs: Long
)

data class PollResponse(
    val ok: Boolean,
    val hasMatch: Boolean,
    val myColor: PieceColor?,
    val isMyTurn: Boolean,
    val pendingTask: ThinkTask?,
    val match: MatchSnapshot?,
    val error: String?,
    val elapsedMs: Long
)

data class SubmitMoveResponse(
    val ok: Boolean,
    val accepted: Boolean,
    val match: MatchSnapshot?,
    val error: String?,
    val elapsedMs: Long
)

/**
 * Pull型 Android クライアント -> アリーナ GAS Webアプリ 通信クライアント
 *
 * GAS Webアプリの POST -> HTTP 302 (script.googleusercontent.com/macros/echo) 仕様に合わせ、
 * 301/302/303 リダイレクトを明示的に GET 追跡することで Android 上でも確実に JSON を受信します。
 */
class ArenaApiClient(
    private val connectTimeoutMs: Int = 10000,
    private val readTimeoutMs: Int = 18000
) {
    fun ping(arenaUrl: String): PingResponse {
        val body = JSONObject().apply {
            put("protocol", "keishi-ai-http")
            put("protocolVersion", "1.0")
            put("action", "ping")
        }
        val res = postJsonFollowGasRedirect(arenaUrl, body.toString())
        if (!res.ok || res.json == null) {
            return PingResponse(false, null, null, res.error ?: "通信失敗", res.elapsedMs)
        }
        val j = res.json
        val ok = j.optBoolean("ok", false)
        return PingResponse(
            ok = ok,
            service = j.optString("service", "").takeIf { it.isNotEmpty() },
            protocolVersion = j.optString("protocolVersion", "").takeIf { it.isNotEmpty() },
            error = if (ok) null else j.optString("error", "接続テスト失敗"),
            elapsedMs = res.elapsedMs
        )
    }

    fun register(
        arenaUrl: String,
        clientId: String,
        name: String,
        author: String,
        version: String,
        profile: AiProfile
    ): RegisterResponse {
        val body = buildRegisterPayload(clientId, name, author, version, profile)
        val res = postJsonFollowGasRedirect(arenaUrl, body.toString())
        if (!res.ok || res.json == null) {
            return RegisterResponse(false, null, res.error ?: "通信失敗", res.elapsedMs)
        }
        val j = res.json
        val ok = j.optBoolean("ok", false)
        val partId = j.optJSONObject("participant")?.optString("id", "")?.takeIf { it.isNotEmpty() }
        return RegisterResponse(ok, partId, if (ok) null else j.optString("error", "登録失敗"), res.elapsedMs)
    }

    fun poll(arenaUrl: String, clientId: String): PollResponse {
        val body = JSONObject().apply {
            put("protocol", "keishi-ai-http")
            put("protocolVersion", "1.0")
            put("action", "client_poll")
            put("clientId", clientId)
        }
        val res = postJsonFollowGasRedirect(arenaUrl, body.toString())
        if (!res.ok || res.json == null) {
            return PollResponse(false, false, null, false, null, null, res.error ?: "通信失敗", res.elapsedMs)
        }
        return try {
            parsePollResponse(res.json, res.elapsedMs)
        } catch (e: Exception) {
            PollResponse(false, false, null, false, null, null, "応答解析エラー: ${e.message}", res.elapsedMs)
        }
    }

    fun submitMove(
        arenaUrl: String,
        clientId: String,
        matchId: String,
        ply: Int,
        choice: MoveChoice
    ): SubmitMoveResponse {
        val body = buildSubmitMovePayload(clientId, matchId, ply, choice)
        val res = postJsonFollowGasRedirect(arenaUrl, body.toString())
        if (!res.ok || res.json == null) {
            return SubmitMoveResponse(false, false, null, res.error ?: "通信失敗", res.elapsedMs)
        }
        val j = res.json
        return try {
            val ok = j.optBoolean("ok", false)
            val accepted = j.optBoolean("accepted", false)
            val match = j.optJSONObject("match")?.let { parseMatchSnapshot(it) }
            SubmitMoveResponse(
                ok = ok,
                accepted = accepted,
                match = match,
                error = if (ok) null else j.optString("error", "着手送信エラー"),
                elapsedMs = res.elapsedMs
            )
        } catch (e: Exception) {
            SubmitMoveResponse(false, false, null, "着手応答解析エラー: ${e.message}", res.elapsedMs)
        }
    }

    fun unregister(arenaUrl: String, clientId: String): Boolean {
        val body = JSONObject().apply {
            put("action", "client_unregister")
            put("clientId", clientId)
        }
        return postJsonFollowGasRedirect(arenaUrl, body.toString()).ok
    }

    private data class RawHttpResult(
        val ok: Boolean,
        val json: JSONObject?,
        val error: String?,
        val elapsedMs: Long
    )

    private fun postJsonFollowGasRedirect(urlStr: String, payload: String): RawHttpResult {
        val startMs = System.currentTimeMillis()
        return try {
            var currentUrl = urlStr.trim()
            var method = "POST"
            var hops = 0
            while (hops < 6) {
                hops++
                val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = method
                    instanceFollowRedirects = false
                    connectTimeout = connectTimeoutMs
                    readTimeout = readTimeoutMs
                    setRequestProperty("Accept", "application/json")
                    if (method == "POST") {
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    }
                }
                if (method == "POST") {
                    conn.outputStream.use { os ->
                        os.write(payload.toByteArray(StandardCharsets.UTF_8))
                    }
                }

                val code = conn.responseCode
                if (code in listOf(301, 302, 303, 307, 308)) {
                    val loc = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (loc.isNullOrBlank()) {
                        return RawHttpResult(false, null, "HTTP $code without Location header", System.currentTimeMillis() - startMs)
                    }
                    currentUrl = URL(URL(currentUrl), loc).toString()
                    if (code == 301 || code == 302 || code == 303) {
                        method = "GET"
                    }
                    continue
                }

                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.use { BufferedReader(InputStreamReader(it, StandardCharsets.UTF_8)).readText() } ?: ""
                conn.disconnect()
                val elapsed = System.currentTimeMillis() - startMs

                if (code !in 200..299) {
                    return RawHttpResult(false, null, "HTTP $code: ${text.take(140)}", elapsed)
                }
                val trimmed = text.trim()
                if (!trimmed.startsWith("{")) {
                    return RawHttpResult(
                        false,
                        null,
                        "JSON以外の応答（GAS公開設定が『全員』か確認してください）: ${trimmed.take(80)}",
                        elapsed
                    )
                }
                return RawHttpResult(true, JSONObject(trimmed), null, elapsed)
            }
            RawHttpResult(false, null, "リダイレクト回数が上限を超えました", System.currentTimeMillis() - startMs)
        } catch (e: Exception) {
            RawHttpResult(false, null, e.message ?: e.javaClass.simpleName, System.currentTimeMillis() - startMs)
        }
    }

    companion object {
        fun buildRegisterPayload(
            clientId: String,
            name: String,
            author: String,
            version: String,
            profile: AiProfile
        ): JSONObject = JSONObject().apply {
            put("protocol", "keishi-ai-http")
            put("protocolVersion", "1.0")
            put("action", "client_register")
            put("clientId", clientId)
            put("name", name)
            put("author", author)
            put("version", version)
            put("aiProfile", profile.wireId)
        }

        fun buildMoveJson(move: KeishiMove): JSONObject = JSONObject().apply {
            when (move) {
                is KeishiMove.Place -> {
                    put("type", "place")
                    put("to", JSONArray().put(move.to.row).put(move.to.col))
                }
                is KeishiMove.Slide -> {
                    put("type", "move")
                    put("from", JSONArray().put(move.from.row).put(move.from.col))
                    put("to", JSONArray().put(move.to.row).put(move.to.col))
                }
            }
        }

        fun buildSubmitMovePayload(
            clientId: String,
            matchId: String,
            ply: Int,
            choice: MoveChoice
        ): JSONObject = JSONObject().apply {
            put("protocol", "keishi-ai-http")
            put("protocolVersion", "1.0")
            put("action", "client_submit_move")
            put("clientId", clientId)
            put("matchId", matchId)
            put("ply", ply)
            put("move", buildMoveJson(choice.move))
            put("thinkMs", choice.thinkMs)
            put("comment", choice.comment)
        }

        fun parseCoord(arr: JSONArray?): Coord? {
            if (arr == null || arr.length() != 2) return null
            return Coord(arr.getInt(0), arr.getInt(1))
        }

        fun parseMovePair(obj: JSONObject?): MovePair? {
            if (obj == null) return null
            val from = parseCoord(obj.optJSONArray("from")) ?: return null
            val to = parseCoord(obj.optJSONArray("to")) ?: return null
            return MovePair(from, to)
        }

        fun parseCoordList(arr: JSONArray?): List<Coord> {
            if (arr == null) return emptyList()
            val out = ArrayList<Coord>(arr.length())
            for (i in 0 until arr.length()) {
                parseCoord(arr.optJSONArray(i))?.let { out += it }
            }
            return out
        }

        fun parseThinkTask(obj: JSONObject): ThinkTask {
            val boardArr = obj.getJSONArray("board")
            val board = List(5) { r ->
                val rowArr = boardArr.getJSONArray(r)
                List(5) { c ->
                    if (rowArr.isNull(c)) null else PieceColor.fromWire(rowArr.optString(c))
                }
            }
            val piecesObj = obj.getJSONObject("pieces")
            val lastObj = obj.optJSONObject("lastMoveByPlayer")
            return ThinkTask(
                matchId = obj.getString("matchId"),
                mode = obj.optString("mode", "standard"),
                ply = obj.getInt("ply"),
                maxPly = obj.optInt("maxPly", 200),
                turn = PieceColor.fromWire(obj.getString("turn")) ?: PieceColor.BLACK,
                phase = obj.getString("phase"),
                timeLimitMs = obj.optInt("timeLimitMs", 10000),
                board = board,
                blackPieces = parseCoordList(piecesObj.optJSONArray("black")),
                whitePieces = parseCoordList(piecesObj.optJSONArray("white")),
                lastMoveBlack = parseMovePair(lastObj?.optJSONObject("black")),
                lastMoveWhite = parseMovePair(lastObj?.optJSONObject("white")),
                forbiddenReturn = parseMovePair(obj.optJSONObject("forbiddenReturn"))
            )
        }

        fun parseMatchSnapshot(obj: JSONObject): MatchSnapshot? {
            if (!obj.optBoolean("hasMatch", true)) return null
            val matchId = obj.optString("matchId", "")
            if (matchId.isBlank()) return null

            val playersObj = obj.optJSONObject("players")
            val blackName = playersObj?.optJSONObject("black")?.optString("name", "先攻(黒)") ?: "先攻(黒)"
            val whiteName = playersObj?.optJSONObject("white")?.optString("name", "後攻(白)") ?: "後攻(白)"
            val piecesObj = obj.optJSONObject("pieces")
            val lastObj = obj.optJSONObject("lastMove")
            val lastMove = if (lastObj != null) {
                val color = PieceColor.fromWire(lastObj.optString("color")) ?: PieceColor.BLACK
                val type = lastObj.optString("type", "move")
                val to = parseCoord(lastObj.optJSONArray("to"))
                val from = parseCoord(lastObj.optJSONArray("from"))
                val mv = when {
                    type == "place" && to != null -> KeishiMove.Place(to)
                    from != null && to != null -> KeishiMove.Slide(from, to)
                    else -> null
                }
                mv?.let {
                    LiveMoveRecord(
                        ply = lastObj.optInt("ply", 0),
                        color = color,
                        move = it,
                        thinkMs = if (lastObj.isNull("thinkMs")) null else lastObj.optLong("thinkMs"),
                        comment = if (lastObj.isNull("comment")) null else lastObj.optString("comment")
                    )
                }
            } else null

            val winSq = obj.optJSONObject("winningSquare")?.optJSONArray("vertices")?.let { parseCoordList(it) }

            return MatchSnapshot(
                matchId = matchId,
                mode = obj.optString("mode", "standard"),
                status = obj.optString("status", "playing"),
                ply = obj.optInt("ply", 0),
                maxPly = obj.optInt("maxPly", 200),
                turn = PieceColor.fromWire(obj.optString("turn")) ?: PieceColor.BLACK,
                phase = obj.optString("phase", "place"),
                blackName = blackName,
                whiteName = whiteName,
                winner = if (obj.isNull("winner")) null else PieceColor.fromWire(obj.optString("winner")),
                reason = if (obj.isNull("reason")) null else obj.optString("reason"),
                blackPieces = parseCoordList(piecesObj?.optJSONArray("black")),
                whitePieces = parseCoordList(piecesObj?.optJSONArray("white")),
                lastMove = lastMove,
                winningSquare = winSq?.takeIf { it.size == 4 }
            )
        }

        fun parsePollResponse(j: JSONObject, elapsedMs: Long): PollResponse {
            val ok = j.optBoolean("ok", false)
            if (!ok) {
                return PollResponse(false, false, null, false, null, null, j.optString("error", "poll失敗"), elapsedMs)
            }
            val hasMatch = j.optBoolean("hasMatch", false)
            val myColor = if (j.isNull("myColor")) null else PieceColor.fromWire(j.optString("myColor"))
            val isMyTurn = j.optBoolean("isMyTurn", false)
            val pending = j.optJSONObject("pendingTask")?.let { parseThinkTask(it) }
            val match = j.optJSONObject("match")?.let { parseMatchSnapshot(it) }
            return PollResponse(true, hasMatch, myColor, isMyTurn, pending, match, null, elapsedMs)
        }
    }
}
