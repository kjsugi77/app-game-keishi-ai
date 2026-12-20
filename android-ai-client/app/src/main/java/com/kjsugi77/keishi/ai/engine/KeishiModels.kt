package com.kjsugi77.keishi.ai.engine

/**
 * 5x5盤面の座標（row=0..4 上から下, col=0..4 左から右）
 */
data class Coord(val row: Int, val col: Int) {
    fun isValid(): Boolean = row in 0..4 && col in 0..4
    fun toBitIndex(): Int = row * 5 + col

    /** KJF v1.0 座標 "xy"（x=col+1, y=row+1） */
    fun toKjfCoord(): String = "${col + 1}${row + 1}"

    companion object {
        fun fromBitIndex(idx: Int): Coord = Coord(idx / 5, idx % 5)

        fun fromKjfCoord(kjf: String): Coord {
            require(kjf.length == 2 && kjf[0] in '1'..'5' && kjf[1] in '1'..'5') {
                "Invalid KJF coord: $kjf"
            }
            return Coord(row = kjf[1] - '1', col = kjf[0] - '1')
        }
    }
}

enum class PieceColor(val wireValue: String, val labelJa: String) {
    BLACK("black", "先攻 (黒)"),
    WHITE("white", "後攻 (白)");

    fun opponent(): PieceColor = if (this == BLACK) WHITE else BLACK

    companion object {
        fun fromWire(v: String?): PieceColor? = when (v) {
            "black" -> BLACK
            "white" -> WHITE
            else -> null
        }
    }
}

enum class AiProfile(val wireId: String, val labelJa: String, val shortLabel: String) {
    SUPER_ULTRA("super_ultra", "超超むずAI", "超超むず"),
    ULTRA("ultra", "超むずAI", "超むず"),
    NORMAL("normal", "ふつうAI", "ふつう"),
    RANDOM("random", "ランダムAI", "ランダム"),
    HUMAN("human", "人間操作モード", "人間");

    companion object {
        fun fromWire(id: String?): AiProfile = entries.firstOrNull { it.wireId == id } ?: SUPER_ULTRA
    }
}

sealed class KeishiMove {
    data class Place(val to: Coord) : KeishiMove()
    data class Slide(val from: Coord, val to: Coord) : KeishiMove()

    fun formatCompact(): String = when (this) {
        is Place -> "配置 ${to.toKjfCoord()}"
        is Slide -> "${from.toKjfCoord()}→${to.toKjfCoord()}"
    }
}

data class MovePair(val from: Coord, val to: Coord)

/**
 * Keishi AI HTTP/JSON Protocol v1.0 の思考リクエスト (think / pendingTask)
 */
data class ThinkTask(
    val matchId: String,
    val mode: String,
    val ply: Int,
    val maxPly: Int,
    val turn: PieceColor,
    val phase: String, // "place" | "move"
    val timeLimitMs: Int,
    val board: List<List<PieceColor?>>,
    val blackPieces: List<Coord>,
    val whitePieces: List<Coord>,
    val lastMoveBlack: MovePair?,
    val lastMoveWhite: MovePair?,
    val forbiddenReturn: MovePair?
)

data class MoveChoice(
    val move: KeishiMove,
    val thinkMs: Long,
    val comment: String,
    val score: Int = 0,
    val depth: Int = 0,
    val nodes: Int = 0
)

data class LiveMoveRecord(
    val ply: Int,
    val color: PieceColor,
    val move: KeishiMove,
    val thinkMs: Long?,
    val comment: String?
)

/**
 * client_poll / client_submit_move で返されるライブ対局スナップショット
 */
data class MatchSnapshot(
    val matchId: String,
    val mode: String,
    val status: String, // "playing" | "finished" | "interrupted"
    val ply: Int,
    val maxPly: Int,
    val turn: PieceColor,
    val phase: String,
    val blackName: String,
    val whiteName: String,
    val winner: PieceColor?,
    val reason: String?,
    val blackPieces: List<Coord>,
    val whitePieces: List<Coord>,
    val lastMove: LiveMoveRecord?,
    val winningSquare: List<Coord>?
)

data class LocalSelfTestReport(
    val passed: Boolean,
    val summary: String,
    val details: List<String>
)
