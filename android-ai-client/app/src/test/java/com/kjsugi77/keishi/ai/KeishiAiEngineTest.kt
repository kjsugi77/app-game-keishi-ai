package com.kjsugi77.keishi.ai

import com.kjsugi77.keishi.ai.engine.AiProfile
import com.kjsugi77.keishi.ai.engine.Coord
import com.kjsugi77.keishi.ai.engine.KeishiAiEngine
import com.kjsugi77.keishi.ai.engine.KeishiMove
import com.kjsugi77.keishi.ai.engine.MovePair
import com.kjsugi77.keishi.ai.engine.PieceColor
import com.kjsugi77.keishi.ai.engine.ThinkTask
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class KeishiAiEngineTest {

    @Test
    fun precomputedSquaresHasExactly50Squares() {
        assertEquals(50, KeishiAiEngine.totalSquareCount)
    }

    @Test
    fun localSelfTestPassesForAllAiProfiles() {
        val engine = KeishiAiEngine(Random(42))
        for (profile in listOf(AiProfile.SUPER_ULTRA, AiProfile.ULTRA, AiProfile.NORMAL, AiProfile.RANDOM)) {
            val report = engine.runLocalSelfTest(profile)
            assertTrue("Self-test failed for $profile: ${report.details}", report.passed)
        }
    }

    @Test
    fun ultraAiRespectsForbiddenReturnAndFindsTiltedWin() {
        val engine = KeishiAiEngine(Random(123))
        val board = MutableList(5) { MutableList<PieceColor?>(5) { null } }
        // 黒が斜め正方形まで1手（(3,2)->(4,2)）かつ (3,2)->(2,2) は戻し禁止
        val black = listOf(Coord(0, 2), Coord(2, 0), Coord(2, 4), Coord(3, 2))
        val white = listOf(Coord(0, 0), Coord(0, 4), Coord(4, 0), Coord(4, 4))
        black.forEach { board[it.row][it.col] = PieceColor.BLACK }
        white.forEach { board[it.row][it.col] = PieceColor.WHITE }

        val task = ThinkTask(
            matchId = "test-tilted",
            mode = "initial_position",
            ply = 5,
            maxPly = 200,
            turn = PieceColor.BLACK,
            phase = "move",
            timeLimitMs = 10000,
            board = board,
            blackPieces = black,
            whitePieces = white,
            lastMoveBlack = MovePair(Coord(2, 2), Coord(3, 2)),
            lastMoveWhite = null,
            forbiddenReturn = MovePair(Coord(3, 2), Coord(2, 2))
        )

        assertFalse(KeishiAiEngine.isLegalMove(task, KeishiMove.Slide(Coord(3, 2), Coord(2, 2))))
        val choice = engine.chooseMove(task, AiProfile.ULTRA, 200L)
        assertEquals(KeishiMove.Slide(Coord(3, 2), Coord(4, 2)), choice.move)
        assertTrue(KeishiAiEngine.isLegalMove(task, choice.move))

        val superChoice = engine.chooseMove(task, AiProfile.SUPER_ULTRA, 200L)
        assertEquals(KeishiMove.Slide(Coord(3, 2), Coord(4, 2)), superChoice.move)
        assertTrue(KeishiAiEngine.isLegalMove(task, superChoice.move))
    }

    @Test
    fun ultraAiBeatsRandomAiInSimulatedGame() {
        val ultra = KeishiAiEngine(Random(2026))
        val randEngine = KeishiAiEngine(Random(9999))

        val board = MutableList(5) { MutableList<PieceColor?>(5) { null } }
        val black = mutableListOf(Coord(0, 0), Coord(0, 2), Coord(2, 0), Coord(4, 4))
        val white = mutableListOf(Coord(0, 4), Coord(2, 4), Coord(4, 0), Coord(4, 2))
        black.forEach { board[it.row][it.col] = PieceColor.BLACK }
        white.forEach { board[it.row][it.col] = PieceColor.WHITE }

        var turn = PieceColor.BLACK
        var lastB: MovePair? = null
        var lastW: MovePair? = null
        var winner: PieceColor? = null

        for (ply in 1..60) {
            val fb = if (turn == PieceColor.BLACK) lastB?.let { MovePair(it.to, it.from) } else lastW?.let { MovePair(it.to, it.from) }
            val task = ThinkTask(
                matchId = "sim",
                mode = "initial_position",
                ply = ply,
                maxPly = 60,
                turn = turn,
                phase = "move",
                timeLimitMs = 5000,
                board = board.map { it.toList() },
                blackPieces = black.toList(),
                whitePieces = white.toList(),
                lastMoveBlack = lastB,
                lastMoveWhite = lastW,
                forbiddenReturn = fb
            )
            val choice = if (turn == PieceColor.BLACK) {
                ultra.chooseMove(task, AiProfile.ULTRA, 120L)
            } else {
                randEngine.chooseMove(task, AiProfile.RANDOM)
            }
            assertTrue("Illegal move at ply $ply: ${choice.move}", KeishiAiEngine.isLegalMove(task, choice.move))
            val mv = choice.move as KeishiMove.Slide
            board[mv.from.row][mv.from.col] = null
            board[mv.to.row][mv.to.col] = turn
            val list = if (turn == PieceColor.BLACK) black else white
            val idx = list.indexOf(mv.from)
            list[idx] = mv.to
            if (turn == PieceColor.BLACK) lastB = MovePair(mv.from, mv.to) else lastW = MovePair(mv.from, mv.to)

            if (KeishiAiEngine.checkSquare(list) != null) {
                winner = turn
                break
            }
            turn = turn.opponent()
        }

        assertNotNull("Expected game to finish with a square win", winner)
        assertEquals(PieceColor.BLACK, winner)
    }

    @Test
    fun superUltraSupportsPlacementAndMovePhasesLegally() {
        val engine = KeishiAiEngine(Random(2026))
        val board = MutableList(5) { MutableList<PieceColor?>(5) { null } }
        board[2][2] = PieceColor.BLACK
        board[0][0] = PieceColor.WHITE
        val placeTask = ThinkTask(
            matchId = "test-place-su",
            mode = "standard",
            ply = 3,
            maxPly = 200,
            turn = PieceColor.BLACK,
            phase = "place",
            timeLimitMs = 10000,
            board = board,
            blackPieces = listOf(Coord(2, 2)),
            whitePieces = listOf(Coord(0, 0)),
            lastMoveBlack = null,
            lastMoveWhite = null,
            forbiddenReturn = null
        )
        val placeChoice = engine.chooseMove(placeTask, AiProfile.SUPER_ULTRA, 150L)
        assertTrue(placeChoice.move is KeishiMove.Place)
        assertTrue(KeishiAiEngine.isLegalMove(placeTask, placeChoice.move))
        assertTrue(placeChoice.comment.contains("超超むず"))
    }
}
