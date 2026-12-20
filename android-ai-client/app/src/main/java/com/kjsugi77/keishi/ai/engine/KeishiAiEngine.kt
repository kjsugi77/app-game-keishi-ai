package com.kjsugi77.keishi.ai.engine

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.random.Random

/**
 * 形四（Keishi）高速ビットボード探索エンジン（Kotlin移植版）
 *
 * 既存 app-game-keishi/ai_engine.js の「超むずAI」アルゴリズム
 * （全50正方形ビットマスク・3頂点リーチ・Zobristハッシュ・置換表・反復深化PVS Alpha-Beta Negamax）を
 * Android 端末上で高速動作するよう Kotlin へ忠実移植しています。
 */
class KeishiAiEngine(private val random: Random = Random.Default) {

    private data class SquarePattern(
        val mask: Int,
        val points: List<Coord>,
        val isTilted: Boolean
    )

    private data class ThreatPattern(
        val mask3: Int,
        val missingIdx: Int,
        val missingBit: Int,
        val isTilted: Boolean,
        val adjMask: Int
    )

    private data class RootCandidate(
        val code: Int,
        val nextBits: Int,
        val nextBan: Int,
        val isImmediateWin: Boolean,
        val isTiltedWin: Boolean,
        val allowsOppImmediateWin: Boolean,
        val allowsOppAxisWin: Boolean,
        var score: Int
    )

    private val ttKeyHi = IntArray(TT_SIZE)
    private val ttKeyLo = IntArray(TT_SIZE)
    private val ttDepth = ByteArray(TT_SIZE)
    private val ttScore = IntArray(TT_SIZE)
    private val ttFlag = ByteArray(TT_SIZE)
    private val ttMove = ShortArray(TT_SIZE)
    private val ttGen = ByteArray(TT_SIZE)
    private val killerMoves = ShortArray(64)

    private var generation = 1
    private var nodes = 0
    private var deadlineMs = 0L
    private var aborted = false
    private val superUltraEngine = SuperUltraKeishiEngine()

    fun chooseMove(task: ThinkTask, profile: AiProfile, overrideBudgetMs: Long? = null): MoveChoice {
        if (profile == AiProfile.SUPER_ULTRA) {
            return superUltraEngine.chooseMove(task, overrideBudgetMs)
        }
        val startedNs = System.nanoTime()

        var blackBits = 0
        var whiteBits = 0
        for (r in 0 until 5) {
            for (c in 0 until 5) {
                when (task.board[r][c]) {
                    PieceColor.BLACK -> blackBits = blackBits or (1 shl (r * 5 + c))
                    PieceColor.WHITE -> whiteBits = whiteBits or (1 shl (r * 5 + c))
                    null -> Unit
                }
            }
        }

        val turn = if (task.turn == PieceColor.BLACK) 0 else 1
        var banBlack = encodeBanFromLastMove(task.lastMoveBlack)
        var banWhite = encodeBanFromLastMove(task.lastMoveWhite)
        if (task.forbiddenReturn != null) {
            val directBan = encodeBanDirect(task.forbiddenReturn)
            if (turn == 0) banBlack = directBan else banWhite = directBan
        }

        if (profile == AiProfile.RANDOM) {
            val legal = getLegalMoves(task)
            require(legal.isNotEmpty()) { "No legal moves available" }
            val pick = legal[random.nextInt(legal.size)]
            val elapsedMs = max(1L, (System.nanoTime() - startedNs) / 1_000_000L)
            return MoveChoice(
                move = pick,
                thinkMs = elapsedMs,
                comment = "ランダム選択 (${legal.size}候補)"
            )
        }

        val pieceCount = Integer.bitCount(blackBits or whiteBits)
        val isUltra = profile == AiProfile.ULTRA
        val maxDepth = if (isUltra) (if (pieceCount < 8) 8 else 10) else 3
        val defaultBudget = if (isUltra) {
            min(1500L, max(300L, (task.timeLimitMs * 0.20).toLong()))
        } else {
            min(260L, max(120L, (task.timeLimitMs * 0.05).toLong()))
        }
        val budgetMs = overrideBudgetMs ?: defaultBudget

        val result = analyzeRoot(
            black = blackBits,
            white = whiteBits,
            turn = turn,
            banBlack = banBlack,
            banWhite = banWhite,
            maxDepth = maxDepth,
            budgetMs = budgetMs,
            tiltedWeight = if (isUltra) 1.0 else 0.55,
            bestOnly = isUltra
        )

        val picked = if (isUltra) {
            result.best
        } else {
            pickNaturalNormalMove(result.candidates)
        }

        val move = decodeMove(picked.code)
        val elapsedMs = max(1L, (System.nanoTime() - startedNs) / 1_000_000L)
        val label = if (isUltra) "超むず" else "ふつう"
        val evalStr = when {
            picked.score >= WIN_SCORE - 500 -> "必勝(+${picked.score})"
            picked.score <= -WIN_SCORE + 500 -> "必敗(${picked.score})"
            else -> "評価${if (picked.score >= 0) "+" else ""}${picked.score}"
        }
        val nodesStr = if (result.nodes >= 10000) "${"%.1f".format(result.nodes / 10000.0)}万局面" else "${result.nodes}局面"
        return MoveChoice(
            move = move,
            thinkMs = elapsedMs,
            comment = "$label 先読み${result.depthReached}手 / $evalStr / $nodesStr",
            score = picked.score,
            depth = result.depthReached,
            nodes = result.nodes
        )
    }

    private fun pickNaturalNormalMove(scored: List<RootCandidate>): RootCandidate {
        if (scored.size == 1) return scored[0]
        val immediateAxis = scored.firstOrNull { it.isImmediateWin && !it.isTiltedWin }
        if (immediateAxis != null) return immediateAxis
        val immediateTilted = scored.firstOrNull { it.isImmediateWin }
        if (immediateTilted != null && random.nextDouble() < 0.70) return immediateTilted

        val safe = scored.filter { !it.allowsOppImmediateWin }
        val avoidAxis = scored.filter { !it.allowsOppAxisWin }
        val base = when {
            safe.isNotEmpty() && random.nextDouble() < 0.75 -> safe
            avoidAxis.isNotEmpty() -> avoidAxis
            else -> scored
        }

        val topScore = base[0].score
        val pool = base.filter { topScore - it.score <= 420 }.take(4).ifEmpty { listOf(base[0]) }
        var sum = 0.0
        val weights = DoubleArray(pool.size) { idx ->
            val diff = max(-1500, pool[idx].score - topScore)
            val w = exp(diff / 180.0)
            sum += w
            w
        }
        var r = random.nextDouble() * sum
        for (i in pool.indices) {
            r -= weights[i]
            if (r <= 0.0) return pool[i]
        }
        return pool[0]
    }

    private data class RootAnalysis(
        val best: RootCandidate,
        val candidates: List<RootCandidate>,
        val depthReached: Int,
        val nodes: Int
    )

    private fun analyzeRoot(
        black: Int,
        white: Int,
        turn: Int,
        banBlack: Int,
        banWhite: Int,
        maxDepth: Int,
        budgetMs: Long,
        tiltedWeight: Double,
        bestOnly: Boolean
    ): RootAnalysis {
        generation = (generation + 1) and 0x7f
        if (generation == 0) generation = 1
        killerMoves.fill(-1)
        nodes = 0
        aborted = false
        deadlineMs = System.currentTimeMillis() + budgetMs

        val myBits = if (turn == 0) black else white
        val oppBits = if (turn == 0) white else black
        val myBan = if (turn == 0) banBlack else banWhite
        val oppBan = if (turn == 0) banWhite else banBlack

        val moves = ShortArray(32)
        val moveCount = generateMoves(myBits, oppBits, myBan, moves)
        require(moveCount > 0) { "No legal moves available" }

        val meta = ArrayList<RootCandidate>(moveCount)
        val oppMoves = ShortArray(32)
        for (i in 0 until moveCount) {
            val code = moves[i].toInt()
            val nextBits = applyNextBits(myBits, code)
            val nextBan = applyNextBan(code)
            val winSq = checkWinMask(nextBits)
            val isWin = winSq != null
            val isTiltedWin = winSq?.isTilted == true

            var oppWin = false
            var oppAxisWin = false
            if (!isWin) {
                val oppCount = generateMoves(oppBits, nextBits, oppBan, oppMoves)
                for (j in 0 until oppCount) {
                    val oppNext = applyNextBits(oppBits, oppMoves[j].toInt())
                    val osq = checkWinMask(oppNext)
                    if (osq != null) {
                        oppWin = true
                        if (!osq.isTilted) oppAxisWin = true
                    }
                }
            }

            meta.add(
                RootCandidate(
                    code = code,
                    nextBits = nextBits,
                    nextBan = nextBan,
                    isImmediateWin = isWin,
                    isTiltedWin = isTiltedWin,
                    allowsOppImmediateWin = oppWin,
                    allowsOppAxisWin = oppAxisWin,
                    score = if (isWin) WIN_SCORE - 1 else CELL_WEIGHTS[toIndexOf(code)]
                )
            )
        }

        if (bestOnly) {
            val instant = meta.firstOrNull { it.isImmediateWin }
            if (instant != null) {
                return RootAnalysis(instant, meta.sortedByDescending { it.score }, 1, nodes)
            }
        }

        var lastCompleted: List<RootCandidate> = meta
        var depthReached = 0

        for (d in 1..maxDepth) {
            val sortedPrev = lastCompleted.sortedByDescending { it.score }
            val currentResults = ArrayList<RootCandidate>(sortedPrev.size)
            var completed = true
            var rootAlpha = -WIN_SCORE * 2
            val rootBeta = WIN_SCORE * 2

            for (i in sortedPrev.indices) {
                val item = sortedPrev[i]
                val score = if (item.isImmediateWin) {
                    WIN_SCORE - 1
                } else {
                    val nb = if (turn == 0) item.nextBits else black
                    val nw = if (turn == 1) item.nextBits else white
                    val nbb = if (turn == 0) item.nextBan else banBlack
                    val nbw = if (turn == 1) item.nextBan else banWhite

                    if (bestOnly && i > 0) {
                        var sc = -negamax(nb, nw, 1 - turn, nbb, nbw, d - 1, -(rootAlpha + 1), -rootAlpha, 1, tiltedWeight)
                        if (!aborted && sc > rootAlpha) {
                            sc = -negamax(nb, nw, 1 - turn, nbb, nbw, d - 1, -rootBeta, -rootAlpha, 1, tiltedWeight)
                        }
                        sc
                    } else {
                        -negamax(nb, nw, 1 - turn, nbb, nbw, d - 1, -rootBeta, if (bestOnly) -rootAlpha else rootBeta, 1, tiltedWeight)
                    }
                }

                if (aborted) {
                    completed = false
                    break
                }
                if (score > rootAlpha) rootAlpha = score
                currentResults.add(item.copy(score = score))
            }

            if (completed) {
                currentResults.sortByDescending { it.score }
                lastCompleted = currentResults
                depthReached = d
                if (lastCompleted[0].score >= WIN_SCORE - 20 && d >= 3) break
            } else {
                break
            }
            if (System.currentTimeMillis() >= deadlineMs) break
        }

        return RootAnalysis(
            best = lastCompleted[0],
            candidates = lastCompleted,
            depthReached = depthReached,
            nodes = nodes
        )
    }

    private fun negamax(
        black: Int,
        white: Int,
        turn: Int,
        banBlack: Int,
        banWhite: Int,
        depth: Int,
        alphaInit: Int,
        beta: Int,
        ply: Int,
        tiltedWeight: Double
    ): Int {
        nodes++
        if ((nodes and 2047) == 0 && System.currentTimeMillis() >= deadlineMs) {
            aborted = true
            return 0
        }

        val myBits = if (turn == 0) black else white
        val oppBits = if (turn == 0) white else black
        val myBan = if (turn == 0) banBlack else banWhite

        var alpha = alphaInit
        val alphaOrig = alphaInit
        val hashHi = computeHashHi(black, white, turn, banBlack, banWhite)
        val hashLo = computeHashLo(black, white, turn, banBlack, banWhite)
        val ttIdx = (hashLo xor hashHi) and TT_MASK
        var ttBestMove = -1

        if (ttGen[ttIdx].toInt() == generation && ttKeyHi[ttIdx] == hashHi && ttKeyLo[ttIdx] == hashLo) {
            ttBestMove = ttMove[ttIdx].toInt()
            if (ttDepth[ttIdx].toInt() >= depth) {
                var ttSc = ttScore[ttIdx]
                if (ttSc > WIN_SCORE - 1000) ttSc -= ply
                else if (ttSc < -WIN_SCORE + 1000) ttSc += ply

                when (ttFlag[ttIdx].toInt()) {
                    FLAG_EXACT -> return ttSc
                    FLAG_LOWER -> if (ttSc > alpha) alpha = ttSc
                    FLAG_UPPER -> if (ttSc < beta) return if (alpha >= ttSc) ttSc else ttSc
                }
                if (alpha >= beta) return ttSc
            }
        }

        if (depth <= 0) {
            return evaluate(myBits, oppBits, myBan, tiltedWeight)
        }

        val moves = ShortArray(32)
        val moveCount = generateMoves(myBits, oppBits, myBan, moves)
        if (moveCount == 0) return -WIN_SCORE + ply

        for (i in 0 until moveCount) {
            val m = moves[i].toInt()
            if (isSquareMask(applyNextBits(myBits, m))) {
                storeTT(ttIdx, hashHi, hashLo, depth, WIN_SCORE - ply - 1, FLAG_EXACT, m)
                return WIN_SCORE - ply - 1
            }
        }

        val scores = IntArray(moveCount)
        val killer = if (ply < 64) killerMoves[ply].toInt() else -1
        for (i in 0 until moveCount) {
            val m = moves[i].toInt()
            scores[i] = when (m) {
                ttBestMove -> 1_000_000
                killer -> 500_000
                else -> CELL_WEIGHTS[toIndexOf(m)] * 10
            }
        }

        var bestScore = Int.MIN_VALUE / 2
        var bestMove = moves[0].toInt()

        for (i in 0 until moveCount) {
            var bestIdx = i
            for (j in i + 1 until moveCount) {
                if (scores[j] > scores[bestIdx]) bestIdx = j
            }
            if (bestIdx != i) {
                val tm = moves[i]; moves[i] = moves[bestIdx]; moves[bestIdx] = tm
                val ts = scores[i]; scores[i] = scores[bestIdx]; scores[bestIdx] = ts
            }

            val m = moves[i].toInt()
            val nextBits = applyNextBits(myBits, m)
            val nextBan = applyNextBan(m)
            val nb = if (turn == 0) nextBits else black
            val nw = if (turn == 1) nextBits else white
            val nbb = if (turn == 0) nextBan else banBlack
            val nbw = if (turn == 1) nextBan else banWhite

            val v = -negamax(nb, nw, 1 - turn, nbb, nbw, depth - 1, -beta, -alpha, ply + 1, tiltedWeight)
            if (aborted) return 0

            if (v > bestScore) {
                bestScore = v
                bestMove = m
            }
            if (v > alpha) alpha = v
            if (alpha >= beta) {
                if (ply < 64) killerMoves[ply] = m.toShort()
                break
            }
        }

        var storeSc = bestScore
        if (storeSc > WIN_SCORE - 1000) storeSc += ply
        else if (storeSc < -WIN_SCORE + 1000) storeSc -= ply

        val outFlag = when {
            bestScore <= alphaOrig -> FLAG_UPPER
            bestScore >= beta -> FLAG_LOWER
            else -> FLAG_EXACT
        }
        storeTT(ttIdx, hashHi, hashLo, depth, storeSc, outFlag, bestMove)
        return bestScore
    }

    private fun storeTT(idx: Int, hi: Int, lo: Int, depth: Int, score: Int, flag: Int, move: Int) {
        if (ttGen[idx].toInt() != generation || ttDepth[idx].toInt() <= depth) {
            ttKeyHi[idx] = hi
            ttKeyLo[idx] = lo
            ttDepth[idx] = depth.toByte()
            ttScore[idx] = score
            ttFlag[idx] = flag.toByte()
            ttMove[idx] = move.toShort()
            ttGen[idx] = generation.toByte()
        }
    }

    private fun evaluate(myBits: Int, oppBits: Int, myBan: Int, tiltedWeight: Double): Int {
        val occupied = myBits or oppBits
        val myCount = Integer.bitCount(myBits)
        val oppCount = Integer.bitCount(oppBits)
        var score = 0

        var b = myBits
        while (b != 0) {
            val idx = Integer.numberOfTrailingZeros(b)
            score += CELL_WEIGHTS[idx] * 6
            b = b and (b - 1)
        }
        b = oppBits
        while (b != 0) {
            val idx = Integer.numberOfTrailingZeros(b)
            score -= CELL_WEIGHTS[idx] * 6
            b = b and (b - 1)
        }

        var myImm = 0.0
        var myRealImm = 0
        var oppImm = 0.0
        var myPot = 0.0
        var oppPot = 0.0

        if (myCount >= 3 || oppCount >= 3) {
            for (tp in THREAT_PATTERNS) {
                val w = if (tp.isTilted) tiltedWeight else 1.0
                if (myCount >= 3 && (myBits and tp.mask3) == tp.mask3) {
                    if ((occupied and tp.missingBit) == 0) {
                        if (myCount < 4) {
                            myImm += w
                            myRealImm++
                        } else {
                            val fourth = myBits xor tp.mask3
                            if ((fourth and tp.adjMask) != 0) {
                                val fromIdx = Integer.numberOfTrailingZeros(fourth)
                                if (((fromIdx shl 5) or tp.missingIdx) != myBan) {
                                    myImm += w
                                    myRealImm++
                                }
                            } else {
                                myPot += w
                            }
                        }
                    } else if ((oppBits and tp.missingBit) != 0) {
                        score += (18.0 * w).toInt()
                    }
                }

                if (oppCount >= 3 && (oppBits and tp.mask3) == tp.mask3) {
                    if ((occupied and tp.missingBit) == 0) {
                        if (oppCount < 4) {
                            oppImm += w
                        } else {
                            val fourth = oppBits xor tp.mask3
                            if ((fourth and tp.adjMask) != 0) oppImm += w else oppPot += w
                        }
                    } else if ((myBits and tp.missingBit) != 0) {
                        score += (28.0 * w).toInt()
                    }
                }
            }
        }

        if (tiltedWeight >= 0.95 && myRealImm > 0) return WIN_SCORE - 200

        score += (myImm * 680.0).toInt()
        score += (myPot * 145.0).toInt()
        score -= (oppImm * 540.0).toInt()
        score -= (oppPot * 125.0).toInt()
        if (myImm >= 1.5) score += 950
        if (oppImm >= 1.5) score -= 1200

        var myPairs = 0.0
        var oppPairs = 0.0
        for (sq in SQUARES) {
            val myIn = myBits and sq.mask
            val oppIn = oppBits and sq.mask
            if (myIn != 0 && oppIn == 0 && Integer.bitCount(myIn) == 2) {
                myPairs += if (sq.isTilted) tiltedWeight else 1.0
            } else if (oppIn != 0 && myIn == 0 && Integer.bitCount(oppIn) == 2) {
                oppPairs += if (sq.isTilted) tiltedWeight else 1.0
            }
        }
        score += ((myPairs - oppPairs) * 30.0).toInt()

        if (myCount == 4) {
            var mob = 0
            var p = myBits
            while (p != 0) {
                mob += Integer.bitCount(ADJ_MASKS[Integer.numberOfTrailingZeros(p)] and occupied.inv())
                p = p and (p - 1)
            }
            score += mob * 8
        }
        if (oppCount == 4) {
            var mob = 0
            var p = oppBits
            while (p != 0) {
                mob += Integer.bitCount(ADJ_MASKS[Integer.numberOfTrailingZeros(p)] and occupied.inv())
                p = p and (p - 1)
            }
            score -= mob * 8
        }

        return score
    }

    private fun generateMoves(myBits: Int, oppBits: Int, myBan: Int, out: ShortArray): Int {
        val occupied = myBits or oppBits
        val myCount = Integer.bitCount(myBits)
        var len = 0
        if (myCount < 4) {
            var empty = occupied.inv() and 0x1ffffff
            while (empty != 0) {
                val idx = Integer.numberOfTrailingZeros(empty)
                out[len++] = idx.toShort()
                empty = empty and (empty - 1)
            }
        } else {
            var pieces = myBits
            while (pieces != 0) {
                val fromIdx = Integer.numberOfTrailingZeros(pieces)
                var targets = ADJ_MASKS[fromIdx] and occupied.inv()
                while (targets != 0) {
                    val toIdx = Integer.numberOfTrailingZeros(targets)
                    val pair = (fromIdx shl 5) or toIdx
                    if (pair != myBan) {
                        out[len++] = (MOVE_IS_SLIDE or pair).toShort()
                    }
                    targets = targets and (targets - 1)
                }
                pieces = pieces and (pieces - 1)
            }
        }
        return len
    }

    private fun applyNextBits(myBits: Int, code: Int): Int {
        if ((code and MOVE_IS_SLIDE) == 0) return myBits or (1 shl code)
        val raw = code and 0x3ff
        val fromIdx = raw ushr 5
        val toIdx = raw and 31
        return (myBits xor (1 shl fromIdx)) or (1 shl toIdx)
    }

    private fun applyNextBan(code: Int): Int {
        if ((code and MOVE_IS_SLIDE) == 0) return -1
        val raw = code and 0x3ff
        val fromIdx = raw ushr 5
        val toIdx = raw and 31
        return (toIdx shl 5) or fromIdx
    }

    private fun toIndexOf(code: Int): Int = if ((code and MOVE_IS_SLIDE) != 0) (code and 31) else code

    private fun computeHashHi(black: Int, white: Int, turn: Int, banBlack: Int, banWhite: Int): Int {
        var h = if (turn == 1) ZOBRIST_TURN_HI else 0
        var b = black
        while (b != 0) { h = h xor ZOBRIST_BLACK_HI[Integer.numberOfTrailingZeros(b)]; b = b and (b - 1) }
        var w = white
        while (w != 0) { h = h xor ZOBRIST_WHITE_HI[Integer.numberOfTrailingZeros(w)]; w = w and (w - 1) }
        if (banBlack >= 0) h = h xor ZOBRIST_BAN_HI[((banBlack ushr 5) * 25 + (banBlack and 31)) % 625]
        if (banWhite >= 0) h = h xor ZOBRIST_BAN_LO[((banWhite ushr 5) * 25 + (banWhite and 31)) % 625]
        return h
    }

    private fun computeHashLo(black: Int, white: Int, turn: Int, banBlack: Int, banWhite: Int): Int {
        var h = if (turn == 1) ZOBRIST_TURN_LO else 0
        var b = black
        while (b != 0) { h = h xor ZOBRIST_BLACK_LO[Integer.numberOfTrailingZeros(b)]; b = b and (b - 1) }
        var w = white
        while (w != 0) { h = h xor ZOBRIST_WHITE_LO[Integer.numberOfTrailingZeros(w)]; w = w and (w - 1) }
        if (banBlack >= 0) h = h xor ZOBRIST_BAN_LO[((banBlack ushr 5) * 25 + (banBlack and 31)) % 625]
        if (banWhite >= 0) h = h xor ZOBRIST_BAN_HI[((banWhite ushr 5) * 25 + (banWhite and 31)) % 625]
        return h
    }

    /**
     * オフライン単体セルフテスト：アリーナ未接続でもAIの合法性・即勝ち発見・禁じ手回避を検証
     */
    fun runLocalSelfTest(profile: AiProfile): LocalSelfTestReport {
        val effectiveProfile = if (profile == AiProfile.HUMAN) AiProfile.ULTRA else profile
        val details = mutableListOf<String>()
        var allOk = true

        // Test 1: 配置フェーズの合法手チェック
        val emptyBoard = List(5) { List<PieceColor?>(5) { null } }
        val placeTask = ThinkTask(
            matchId = "local-test-1",
            mode = "standard",
            ply = 1,
            maxPly = 200,
            turn = PieceColor.BLACK,
            phase = "place",
            timeLimitMs = 10000,
            board = emptyBoard,
            blackPieces = emptyList(),
            whitePieces = emptyList(),
            lastMoveBlack = null,
            lastMoveWhite = null,
            forbiddenReturn = null
        )
        val c1 = chooseMove(placeTask, effectiveProfile, 150L)
        val ok1 = isLegalMove(placeTask, c1.move)
        details += "① 配置ルール確認（空きマスへの配置）: ${if (ok1) "通過" else "不合格"} [${c1.move.formatCompact()} / ${c1.thinkMs}ms]"
        if (!ok1) allOk = false

        // Test 2: 移動フェーズ＋斜め1手勝ち発見＋禁じ手回避
        // 黒: (0,2), (2,0), (2,4), (3,2) -> (3,2)→(4,2) で大斜め正方形完成
        val b2 = MutableList(5) { MutableList<PieceColor?>(5) { null } }
        val blackPts = listOf(Coord(0, 2), Coord(2, 0), Coord(2, 4), Coord(3, 2))
        val whitePts = listOf(Coord(0, 0), Coord(0, 4), Coord(4, 0), Coord(4, 4))
        blackPts.forEach { b2[it.row][it.col] = PieceColor.BLACK }
        whitePts.forEach { b2[it.row][it.col] = PieceColor.WHITE }

        val moveTask = ThinkTask(
            matchId = "local-test-2",
            mode = "initial_position",
            ply = 5,
            maxPly = 200,
            turn = PieceColor.BLACK,
            phase = "move",
            timeLimitMs = 10000,
            board = b2,
            blackPieces = blackPts,
            whitePieces = whitePts,
            lastMoveBlack = MovePair(Coord(2, 2), Coord(3, 2)),
            lastMoveWhite = MovePair(Coord(3, 4), Coord(4, 4)),
            forbiddenReturn = MovePair(Coord(3, 2), Coord(2, 2))
        )
        val c2 = chooseMove(moveTask, effectiveProfile, 250L)
        val ok2 = isLegalMove(moveTask, c2.move)
        val foundWin = c2.move == KeishiMove.Slide(Coord(3, 2), Coord(4, 2))
        details += "② 移動ルール確認（周囲8方向・戻し禁止回避）: ${if (ok2) "通過" else "不合格"} [${c2.move.formatCompact()} / ${c2.thinkMs}ms]"
        if (effectiveProfile == AiProfile.ULTRA) {
            details += "③ 勝利判定確認（1手勝ちの発見）: ${if (foundWin) "通過" else "不合格"}"
        }
        if (!ok2 || (effectiveProfile == AiProfile.ULTRA && !foundWin)) allOk = false

        return LocalSelfTestReport(
            passed = allOk,
            summary = if (allOk) "端末内AIチェック通過（通信なし・${effectiveProfile.labelJa}）" else "端末内AIチェックで不合格あり",
            details = details
        )
    }

    companion object {
        private const val MOVE_IS_SLIDE = 0x400
        private const val WIN_SCORE = 100_000
        private const val TT_SIZE = 1 shl 16
        private const val TT_MASK = TT_SIZE - 1
        private const val FLAG_EXACT = 0
        private const val FLAG_LOWER = 1
        private const val FLAG_UPPER = 2

        private val ADJ_MASKS = IntArray(25)
        private val CELL_WEIGHTS = IntArray(25)
        private val SQUARES: List<SquarePattern>
        private val SQUARE_MASK_SET: HashSet<Int>
        private val THREAT_PATTERNS: List<ThreatPattern>

        private val ZOBRIST_BLACK_HI = IntArray(25)
        private val ZOBRIST_BLACK_LO = IntArray(25)
        private val ZOBRIST_WHITE_HI = IntArray(25)
        private val ZOBRIST_WHITE_LO = IntArray(25)
        private const val ZOBRIST_TURN_HI = 0x5a3c9e17
        private const val ZOBRIST_TURN_LO = 0x2f81b4d3
        private val ZOBRIST_BAN_HI = IntArray(625)
        private val ZOBRIST_BAN_LO = IntArray(625)

        init {
            for (r in 0 until 5) {
                for (c in 0 until 5) {
                    var adj = 0
                    for (dr in -1..1) {
                        for (dc in -1..1) {
                            if (dr == 0 && dc == 0) continue
                            val nr = r + dr
                            val nc = c + dc
                            if (nr in 0..4 && nc in 0..4) {
                                adj = adj or (1 shl (nr * 5 + nc))
                            }
                        }
                    }
                    ADJ_MASKS[r * 5 + c] = adj
                }
            }

            val sqList = mutableListOf<SquarePattern>()
            val seen = HashSet<Int>()
            for (r in 0 until 5) {
                for (c in 0 until 5) {
                    for (dr in 0 until 5) {
                        for (dc in 0 until 5) {
                            if (dr == 0 && dc == 0) continue
                            val pts = listOf(
                                Coord(r, c),
                                Coord(r + dr, c + dc),
                                Coord(r + dr - dc, c + dc + dr),
                                Coord(r - dc, c + dr)
                            )
                            if (pts.all { it.isValid() }) {
                                var mask = 0
                                for (p in pts) mask = mask or (1 shl p.toBitIndex())
                                if (seen.add(mask)) {
                                    val isTilted = dr != 0 && dc != 0
                                    val cy = pts.sumOf { it.row } / 4.0
                                    val cx = pts.sumOf { it.col } / 4.0
                                    val ordered = pts.sortedBy { atan2(it.row - cy, it.col - cx) }
                                    sqList += SquarePattern(mask, ordered, isTilted)
                                    for (p in ordered) {
                                        CELL_WEIGHTS[p.toBitIndex()] += if (isTilted) 3 else 4
                                    }
                                }
                            }
                        }
                    }
                }
            }
            SQUARES = sqList
            SQUARE_MASK_SET = seen

            val tpList = mutableListOf<ThreatPattern>()
            for (sq in SQUARES) {
                for (miss in sq.points) {
                    val missIdx = miss.toBitIndex()
                    val missBit = 1 shl missIdx
                    tpList += ThreatPattern(
                        mask3 = sq.mask xor missBit,
                        missingIdx = missIdx,
                        missingBit = missBit,
                        isTilted = sq.isTilted,
                        adjMask = ADJ_MASKS[missIdx]
                    )
                }
            }
            THREAT_PATTERNS = tpList

            var seed = 0x12345678
            fun nextRand(): Int {
                seed = seed xor (seed shl 13)
                seed = seed xor (seed ushr 17)
                seed = seed xor (seed shl 5)
                return seed
            }
            for (i in 0 until 25) {
                ZOBRIST_BLACK_HI[i] = nextRand()
                ZOBRIST_BLACK_LO[i] = nextRand()
                ZOBRIST_WHITE_HI[i] = nextRand()
                ZOBRIST_WHITE_LO[i] = nextRand()
            }
            for (i in 0 until 625) {
                ZOBRIST_BAN_HI[i] = nextRand()
                ZOBRIST_BAN_LO[i] = nextRand()
            }
        }

        val totalSquareCount: Int get() = SQUARES.size

        fun isSquareMask(bits: Int): Boolean = SQUARE_MASK_SET.contains(bits)

        private fun checkWinMask(bits: Int): SquarePattern? {
            if (!SQUARE_MASK_SET.contains(bits)) return null
            return SQUARES.firstOrNull { it.mask == bits }
        }

        fun checkSquare(coords: List<Coord>): List<Coord>? {
            if (coords.size != 4 || coords.any { !it.isValid() }) return null
            var mask = 0
            for (c in coords) mask = mask or (1 shl c.toBitIndex())
            return checkWinMask(mask)?.points
        }

        private fun encodeBanFromLastMove(lm: MovePair?): Int {
            if (lm == null) return -1
            return (lm.to.toBitIndex() shl 5) or lm.from.toBitIndex()
        }

        private fun encodeBanDirect(fb: MovePair): Int = (fb.from.toBitIndex() shl 5) or fb.to.toBitIndex()

        fun decodeMove(code: Int): KeishiMove {
            if ((code and MOVE_IS_SLIDE) == 0) {
                return KeishiMove.Place(Coord.fromBitIndex(code))
            }
            val raw = code and 0x3ff
            return KeishiMove.Slide(
                from = Coord.fromBitIndex(raw ushr 5),
                to = Coord.fromBitIndex(raw and 31)
            )
        }

        fun getLegalMoves(task: ThinkTask): List<KeishiMove> {
            val out = mutableListOf<KeishiMove>()
            if (task.phase == "place") {
                for (r in 0 until 5) {
                    for (c in 0 until 5) {
                        if (task.board[r][c] == null) out += KeishiMove.Place(Coord(r, c))
                    }
                }
                return out
            }
            val myPieces = if (task.turn == PieceColor.BLACK) task.blackPieces else task.whitePieces
            val ban = task.forbiddenReturn
            for (from in myPieces) {
                for (dr in -1..1) {
                    for (dc in -1..1) {
                        if (dr == 0 && dc == 0) continue
                        val nr = from.row + dr
                        val nc = from.col + dc
                        if (nr !in 0..4 || nc !in 0..4) continue
                        if (task.board[nr][nc] != null) continue
                        val to = Coord(nr, nc)
                        if (ban != null && ban.from == from && ban.to == to) continue
                        out += KeishiMove.Slide(from, to)
                    }
                }
            }
            return out
        }

        fun isLegalMove(task: ThinkTask, move: KeishiMove): Boolean = when (move) {
            is KeishiMove.Place -> {
                task.phase == "place" &&
                    move.to.isValid() &&
                    task.board[move.to.row][move.to.col] == null
            }
            is KeishiMove.Slide -> {
                val ban = task.forbiddenReturn
                val dr = abs(move.from.row - move.to.row)
                val dc = abs(move.from.col - move.to.col)
                task.phase == "move" &&
                    move.from.isValid() &&
                    move.to.isValid() &&
                    max(dr, dc) == 1 &&
                    task.board[move.from.row][move.from.col] == task.turn &&
                    task.board[move.to.row][move.to.col] == null &&
                    !(ban != null && ban.from == move.from && ban.to == move.to)
            }
        }
    }
}
