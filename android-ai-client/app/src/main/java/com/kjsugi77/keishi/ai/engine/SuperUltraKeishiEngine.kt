package com.kjsugi77.keishi.ai.engine

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * 超超むず AI (SuperUltraKeishiEngine) — 次世代高速ビットボード探索エンジン
 *
 * GAS版 ai-templates/gas-super-ultra-ai/Code.gs と同一の v2.2 アルゴリズム（Kotlin移植版）。
 * Quadivex (QDX3) および WebKC (Rust版 L7) との実測ベンチマーク（24〜48局セット・A/Bチューニング）に基づき、
 * 以下を統合して進化させています:
 * - ゼロアロケーション平坦配列 ＋ 50bit SQ_OF_CELL ＋ インクリメンタル64bit Zobristハッシュ
 * - ウォーム置換表 524,288 エントリ（対局を跨いで再利用・世代管理置換）
 * - 反復深化 ＋ Aspiration Window ＋ PVS ＋ 脅威非縮小 LMR ＋ 選択的 Null Move Pruning
 * - 脅威延長（相手の即勝ち脅威＝大パンチ局面で+1手延長・最大4手）＋ threatLeaf
 * - 探索内反復局面検出（勝勢での千日手回避・劣勢での引き分け狙い）
 * - 評価関数: 正方形構成数ベースの中央重み(sqCell6) ＋ 2頂点ペア(pair30) ＋ SKR自乗形四率(skr3)
 *   ＋ 距離別3頂点リーチ ＋ 戻し禁止潜在脅威 ＋ ダブル脅威 ＋ 機動性・結束・詰まり石ペナルティ
 */
class SuperUltraKeishiEngine {

    private val ttHashHi = IntArray(TT_SIZE)
    private val ttHashLo = IntArray(TT_SIZE)
    private val ttVal = IntArray(TT_SIZE)
    private val ttMove = ShortArray(TT_SIZE)
    private val ttDepth = ByteArray(TT_SIZE)
    private val ttFlag = ByteArray(TT_SIZE)
    private val ttGen = ByteArray(TT_SIZE)

    private val hist = IntArray(2 * 625)
    private val killer0 = IntArray(MAX_PLY)
    private val killer1 = IntArray(MAX_PLY)
    private val counterMv = IntArray(2 * 626)

    private val moveBuf = IntArray(MAX_PLY * 32)
    private val rankBuf = IntArray(MAX_PLY * 32)
    private val pathHashHi = IntArray(MAX_PLY + 8)
    private val pathHashLo = IntArray(MAX_PLY + 8)

    private var black = 0
    private var white = 0
    private var turn = 0
    private var lastB = -1
    private var lastW = -1
    private var hashHi = 0
    private var hashLo = 0
    private var generation = 1
    private var nodes = 0
    private var ttHits = 0
    private var nodeLimit = 20_000_000
    private var deadlineMs = 0L
    private var cutoff = false
    private var finishedDepth = 0
    private var finishedScore = 0

    fun clearTT() {
        ttGen.fill(0)
        hist.fill(0)
        counterMv.fill(-1)
        killer0.fill(-1)
        killer1.fill(-1)
    }

    fun chooseMove(task: ThinkTask, overrideBudgetMs: Long? = null): MoveChoice {
        val startedNs = System.nanoTime()

        var b = 0
        var w = 0
        for (r in 0 until 5) {
            for (c in 0 until 5) {
                when (task.board[r][c]) {
                    PieceColor.BLACK -> b = b or (1 shl (r * 5 + c))
                    PieceColor.WHITE -> w = w or (1 shl (r * 5 + c))
                    null -> Unit
                }
            }
        }

        val side = if (task.turn == PieceColor.BLACK) 0 else 1
        var lb = encodeLastMove(task.lastMoveBlack)
        var lw = encodeLastMove(task.lastMoveWhite)
        if (task.forbiddenReturn != null) {
            val fbFrom = task.forbiddenReturn.from.toBitIndex()
            val fbTo = task.forbiddenReturn.to.toBitIndex()
            val prevEnc = fbTo * 25 + fbFrom
            if (side == 0) lb = prevEnc else lw = prevEnc
        }

        val defaultBudget = min(3000L, max(400L, (task.timeLimitMs * 0.30).toLong()))
        val budgetMs = overrideBudgetMs ?: defaultBudget

        val mv = searchLimited(b, w, side, lb, lw, budgetMs, 0, 0)
        require(mv >= 0) { "No legal moves available" }

        val protoMove = if ((mv and MOVE_SLIDE) == 0) {
            KeishiMove.Place(Coord.fromBitIndex(mv and 31))
        } else {
            val fromIdx = (mv shr 5) and 31
            val toIdx = mv and 31
            KeishiMove.Slide(Coord.fromBitIndex(fromIdx), Coord.fromBitIndex(toIdx))
        }

        val elapsedMs = max(1L, (System.nanoTime() - startedNs) / 1_000_000L)
        val evalStr = when {
            finishedScore >= MATEBOUND -> "必勝(+$finishedScore)"
            finishedScore <= -MATEBOUND -> "必敗($finishedScore)"
            else -> "評価${if (finishedScore >= 0) "+" else ""}$finishedScore"
        }
        val nodesStr = if (nodes >= 10000) "${"%.1f".format(nodes / 10000.0)}万局面" else "${nodes}局面"
        return MoveChoice(
            move = protoMove,
            thinkMs = elapsedMs,
            comment = "超超むず 先読み${finishedDepth}手 / $evalStr / $nodesStr",
            score = finishedScore,
            depth = finishedDepth,
            nodes = nodes
        )
    }

    private fun encodeLastMove(lm: MovePair?): Int {
        if (lm == null) return -1
        return lm.from.toBitIndex() * 25 + lm.to.toBitIndex()
    }

    private fun setup(b: Int, w: Int, side: Int, lb: Int, lw: Int) {
        black = b and ALLMASK
        white = w and ALLMASK
        turn = side and 1
        lastB = if (lb in 0..624) lb else -1
        lastW = if (lw in 0..624) lw else -1
        hashHi = 0
        hashLo = 0
        var t = black
        while (t != 0) {
            val p = Integer.numberOfTrailingZeros(t)
            t = t and (t - 1)
            hashHi = hashHi xor ZOB_HI[p]
            hashLo = hashLo xor ZOB_LO[p]
        }
        t = white
        while (t != 0) {
            val q = Integer.numberOfTrailingZeros(t)
            t = t and (t - 1)
            hashHi = hashHi xor ZOB_HI[25 + q]
            hashLo = hashLo xor ZOB_LO[25 + q]
        }
        hashHi = hashHi xor ZLAST_HI[lastB + 1] xor ZLAST_HI[626 + lastW + 1]
        hashLo = hashLo xor ZLAST_LO[lastB + 1] xor ZLAST_LO[626 + lastW + 1]
        if (turn != 0) {
            hashHi = hashHi xor ZTURN_HI
            hashLo = hashLo xor ZTURN_LO
        }
    }

    private fun isSquareOnCell(bits: Int, cellIdx: Int): Boolean {
        var lo = SQ_OF_CELL_LO[cellIdx]
        while (lo != 0) {
            val s = Integer.numberOfTrailingZeros(lo)
            lo = lo and (lo - 1)
            if (SQUARES[s] == bits) return true
        }
        var hi = SQ_OF_CELL_HI[cellIdx]
        while (hi != 0) {
            val s = Integer.numberOfTrailingZeros(hi) + 25
            hi = hi and (hi - 1)
            if (SQUARES[s] == bits) return true
        }
        return false
    }

    private fun genMoves(base: Int): Int {
        var n = 0
        val my = if (turn == 0) black else white
        val opp = if (turn == 0) white else black
        val occ = my or opp
        val myCount = Integer.bitCount(my)

        if (myCount < 4) {
            var empty = occ.inv() and ALLMASK
            while (empty != 0) {
                val eIdx = Integer.numberOfTrailingZeros(empty)
                empty = empty and (empty - 1)
                moveBuf[base + n++] = eIdx
            }
            return n
        }

        val last = if (turn == 0) lastB else lastW
        val badFrom = if (last >= 0) last % 25 else -1
        val badTo = if (last >= 0) last / 25 else -1
        var pieces = my
        while (pieces != 0) {
            val f = Integer.numberOfTrailingZeros(pieces)
            pieces = pieces and (pieces - 1)
            var targets = ADJ_MASKS[f] and occ.inv()
            val banTo = if (f == badFrom) badTo else -1
            while (targets != 0) {
                val to = Integer.numberOfTrailingZeros(targets)
                targets = targets and (targets - 1)
                if (to == banTo) continue
                moveBuf[base + n++] = MOVE_SLIDE or (f shl 5) or to
            }
        }
        return n
    }

    private fun findWinningMove(p: Int): Int {
        val my = if (p == 0) black else white
        val myCount = Integer.bitCount(my)
        if (myCount < 3) return -1
        val opp = if (p == 0) white else black
        val occ = my or opp

        var activeLo = 0
        var activeHi = 0
        var tmp = my
        while (tmp != 0) {
            val c = Integer.numberOfTrailingZeros(tmp)
            tmp = tmp and (tmp - 1)
            activeLo = activeLo or SQ_OF_CELL_LO[c]
            activeHi = activeHi or SQ_OF_CELL_HI[c]
        }

        if (myCount < 4) {
            while (activeLo != 0) {
                val s = Integer.numberOfTrailingZeros(activeLo)
                activeLo = activeLo and (activeLo - 1)
                val sq = SQUARES[s]
                if ((sq and opp) != 0) continue
                val h = sq and my
                if (Integer.bitCount(h) == 3) {
                    val miss = sq xor h
                    if ((miss and occ) == 0) return Integer.numberOfTrailingZeros(miss)
                }
            }
            while (activeHi != 0) {
                val s = Integer.numberOfTrailingZeros(activeHi) + 25
                activeHi = activeHi and (activeHi - 1)
                val sq = SQUARES[s]
                if ((sq and opp) != 0) continue
                val h = sq and my
                if (Integer.bitCount(h) == 3) {
                    val miss = sq xor h
                    if ((miss and occ) == 0) return Integer.numberOfTrailingZeros(miss)
                }
            }
            return -1
        }

        val last = if (p == 0) lastB else lastW
        val badFrom = if (last >= 0) last % 25 else -1
        val badTo = if (last >= 0) last / 25 else -1

        while (activeLo != 0) {
            val s = Integer.numberOfTrailingZeros(activeLo)
            activeLo = activeLo and (activeLo - 1)
            val sq = SQUARES[s]
            if ((sq and opp) != 0) continue
            val h = sq and my
            if (Integer.bitCount(h) != 3) continue
            val m = sq xor h
            if ((m and occ) != 0) continue
            val f = Integer.numberOfTrailingZeros(my xor h)
            val t = Integer.numberOfTrailingZeros(m)
            if (ADJ_MAT[f * 25 + t] != 0.toByte() && !(f == badFrom && t == badTo)) {
                return MOVE_SLIDE or (f shl 5) or t
            }
        }
        while (activeHi != 0) {
            val s = Integer.numberOfTrailingZeros(activeHi) + 25
            activeHi = activeHi and (activeHi - 1)
            val sq = SQUARES[s]
            if ((sq and opp) != 0) continue
            val h = sq and my
            if (Integer.bitCount(h) != 3) continue
            val m = sq xor h
            if ((m and occ) != 0) continue
            val f = Integer.numberOfTrailingZeros(my xor h)
            val t = Integer.numberOfTrailingZeros(m)
            if (ADJ_MAT[f * 25 + t] != 0.toByte() && !(f == badFrom && t == badTo)) {
                return MOVE_SLIDE or (f shl 5) or t
            }
        }
        return -1
    }

    private fun evaluate(): Int {
        var s0 = 0
        var s1 = 0
        val occ = black or white
        val bCnt = Integer.bitCount(black)
        val wCnt = Integer.bitCount(white)
        val isPlace = bCnt < 4 || wCnt < 4

        val bBadFrom = if (lastB >= 0) lastB % 25 else -1
        val bBadTo = if (lastB >= 0) lastB / 25 else -1
        val wBadFrom = if (lastW >= 0) lastW % 25 else -1
        val wBadTo = if (lastW >= 0) lastW / 25 else -1

        var bx0 = 0; var by0 = 0; var bx1 = 0; var by1 = 0; var bx2 = 0; var by2 = 0; var bx3 = 0; var by3 = 0; var bi = 0
        var tb = black
        while (tb != 0) {
            val cb = Integer.numberOfTrailingZeros(tb)
            tb = tb and (tb - 1)
            s0 += if (isPlace) PLACE_CELL_W[cb] else CELL_POS_BONUS[cb] + CELL_SQ_WEIGHT[cb] * EVAL_SQ_CELL_MULT
            if (!isPlace) {
                val crb = cb / 5
                val ccb = cb % 5
                when (bi) {
                    0 -> { bx0 = ccb; by0 = crb }
                    1 -> { bx1 = ccb; by1 = crb }
                    2 -> { bx2 = ccb; by2 = crb }
                    else -> { bx3 = ccb; by3 = crb }
                }
                bi++
                val adjB = ADJ_MASKS[cb]
                val degB = Integer.bitCount(adjB and occ.inv())
                s0 += degB * EVAL_MOB_W + Integer.bitCount(adjB and black) * EVAL_COHESION
                if (degB == 0) s0 -= EVAL_TRAP_PENALTY
                else if (degB == 1) s0 -= EVAL_TRAP_PENALTY shr 2
            }
        }

        var wx0 = 0; var wy0 = 0; var wx1 = 0; var wy1 = 0; var wx2 = 0; var wy2 = 0; var wx3 = 0; var wy3 = 0; var wi = 0
        var tw = white
        while (tw != 0) {
            val cw = Integer.numberOfTrailingZeros(tw)
            tw = tw and (tw - 1)
            s1 += if (isPlace) PLACE_CELL_W[cw] else CELL_POS_BONUS[cw] + CELL_SQ_WEIGHT[cw] * EVAL_SQ_CELL_MULT
            if (!isPlace) {
                val crw = cw / 5
                val ccw = cw % 5
                when (wi) {
                    0 -> { wx0 = ccw; wy0 = crw }
                    1 -> { wx1 = ccw; wy1 = crw }
                    2 -> { wx2 = ccw; wy2 = crw }
                    else -> { wx3 = ccw; wy3 = crw }
                }
                wi++
                val adjW = ADJ_MASKS[cw]
                val degW = Integer.bitCount(adjW and occ.inv())
                s1 += degW * EVAL_MOB_W + Integer.bitCount(adjW and white) * EVAL_COHESION
                if (degW == 0) s1 -= EVAL_TRAP_PENALTY
                else if (degW == 1) s1 -= EVAL_TRAP_PENALTY shr 2
            }
        }

        if (!isPlace) {
            s0 += computeSkr(bx0, by0, bx1, by1, bx2, by2, bx3, by3) * EVAL_SKR_MULT
            s1 += computeSkr(wx0, wy0, wx1, wy1, wx2, wy2, wx3, wy3) * EVAL_SKR_MULT
        }

        var win0 = 0
        var win1 = 0
        var r30 = 0
        var r31 = 0
        var winMask0 = 0
        var winMask1 = 0

        for (i in 0 until 50) {
            val sq = SQUARES[i]
            val mb = sq and black
            val mw = sq and white
            if (mw == 0 && mb != 0) {
                val bc = Integer.bitCount(mb)
                s0 += SHAPE_W[bc]
                if (bc == 2) {
                    s0 += EVAL_PAIR_BONUS
                } else if (bc == 3) {
                    r30++
                    val missB = sq xor mb
                    val missIdxB = Integer.numberOfTrailingZeros(missB)
                    if ((missB and occ) == 0) {
                        if (bCnt < 4) {
                            if ((winMask0 and missB) == 0) { winMask0 = winMask0 or missB; win0++ }
                        } else {
                            val fB = Integer.numberOfTrailingZeros(black xor mb)
                            val dB = CHEB_DIST[fB * 25 + missIdxB].toInt()
                            if (dB == 1) {
                                if (fB == bBadFrom && missIdxB == bBadTo) s0 += EVAL_BANNED_WIN_BONUS
                                else if ((winMask0 and missB) == 0) { winMask0 = winMask0 or missB; win0++ }
                            } else if (dB == 2) {
                                val bridgeB = ADJ_MASKS[fB] and ADJ_MASKS[missIdxB] and occ.inv()
                                s0 += if (bridgeB != 0) EVAL_DIST2_BONUS else EVAL_DIST2_BONUS shr 1
                            }
                        }
                    } else if ((white and missB) != 0) {
                        val fBp = if (bCnt == 4) Integer.numberOfTrailingZeros(black xor mb) else -1
                        s0 += if (fBp >= 0 && ADJ_MAT[fBp * 25 + missIdxB] != 0.toByte()) EVAL_OPP_PIN_BONUS else 14
                    }
                }
            } else if (mb == 0 && mw != 0) {
                val wc = Integer.bitCount(mw)
                s1 += SHAPE_W[wc]
                if (wc == 2) {
                    s1 += EVAL_PAIR_BONUS
                } else if (wc == 3) {
                    r31++
                    val missW = sq xor mw
                    val missIdxW = Integer.numberOfTrailingZeros(missW)
                    if ((missW and occ) == 0) {
                        if (wCnt < 4) {
                            if ((winMask1 and missW) == 0) { winMask1 = winMask1 or missW; win1++ }
                        } else {
                            val fW = Integer.numberOfTrailingZeros(white xor mw)
                            val dW = CHEB_DIST[fW * 25 + missIdxW].toInt()
                            if (dW == 1) {
                                if (fW == wBadFrom && missIdxW == wBadTo) s1 += EVAL_BANNED_WIN_BONUS
                                else if ((winMask1 and missW) == 0) { winMask1 = winMask1 or missW; win1++ }
                            } else if (dW == 2) {
                                val bridgeW = ADJ_MASKS[fW] and ADJ_MASKS[missIdxW] and occ.inv()
                                s1 += if (bridgeW != 0) EVAL_DIST2_BONUS else EVAL_DIST2_BONUS shr 1
                            }
                        }
                    } else if ((black and missW) != 0) {
                        val fWp = if (wCnt == 4) Integer.numberOfTrailingZeros(white xor mw) else -1
                        s1 += if (fWp >= 0 && ADJ_MAT[fWp * 25 + missIdxW] != 0.toByte()) EVAL_OPP_PIN_BONUS else 14
                    }
                }
            }
        }

        s0 += min(3, r30) * EVAL_REACH3_MULT
        s1 += min(3, r31) * EVAL_REACH3_MULT
        if (win0 > 0) s0 += EVAL_IMMEDIATE_WIN + if (win0 >= 2) EVAL_DOUBLE_WIN else 0
        if (win1 > 0) s1 += EVAL_IMMEDIATE_WIN + if (win1 >= 2) EVAL_DOUBLE_WIN else 0

        return if (turn == 0) s0 - s1 else s1 - s0
    }

    private fun computeSkr(
        x0: Int, y0: Int, x1: Int, y1: Int, x2: Int, y2: Int, x3: Int, y3: Int
    ): Int {
        var minD = 99
        var maxD = 0
        fun upd(dx: Int, dy: Int) {
            val d = dx * dx + dy * dy
            if (d < minD) minD = d
            if (d > maxD) maxD = d
        }
        upd(x0 - x1, y0 - y1)
        upd(x0 - x2, y0 - y2)
        upd(x0 - x3, y0 - y3)
        upd(x1 - x2, y1 - y2)
        upd(x1 - x3, y1 - y3)
        upd(x2 - x3, y2 - y3)
        return if (maxD > 0) (200 * minD) / maxD else 0
    }

    private fun moveCreatesThreat(nextMy: Int, opp: Int, occ: Int, toIdx: Int, myCount: Int, nextLast: Int): Boolean {
        if (myCount < 3) return false
        val badFrom = if (nextLast >= 0) nextLast % 25 else -1
        val badTo = if (nextLast >= 0) nextLast / 25 else -1

        var lo = SQ_OF_CELL_LO[toIdx]
        while (lo != 0) {
            val s = Integer.numberOfTrailingZeros(lo)
            lo = lo and (lo - 1)
            val sq = SQUARES[s]
            if ((sq and opp) != 0) continue
            val h = sq and nextMy
            if (Integer.bitCount(h) != 3) continue
            val m = sq xor h
            if ((m and occ) != 0) continue
            if (myCount < 4) return true
            val f = Integer.numberOfTrailingZeros(nextMy xor h)
            val t = Integer.numberOfTrailingZeros(m)
            if (ADJ_MAT[f * 25 + t] != 0.toByte() && !(f == badFrom && t == badTo)) return true
        }
        var hi = SQ_OF_CELL_HI[toIdx]
        while (hi != 0) {
            val s = Integer.numberOfTrailingZeros(hi) + 25
            hi = hi and (hi - 1)
            val sq = SQUARES[s]
            if ((sq and opp) != 0) continue
            val h = sq and nextMy
            if (Integer.bitCount(h) != 3) continue
            val m = sq xor h
            if ((m and occ) != 0) continue
            if (myCount < 4) return true
            val f = Integer.numberOfTrailingZeros(nextMy xor h)
            val t = Integer.numberOfTrailingZeros(m)
            if (ADJ_MAT[f * 25 + t] != 0.toByte() && !(f == badFrom && t == badTo)) return true
        }
        return false
    }

    private fun rankMove(mv: Int, ttmove: Int, ply: Int, cmv: Int): Int {
        if (mv == ttmove) return 200_000_000
        val side = turn
        val my = if (side == 0) black else white
        val opp = if (side == 0) white else black
        val isSlide = (mv and MOVE_SLIDE) != 0
        val fIdx = if (isSlide) (mv shr 5) and 31 else -1
        val tIdx = mv and 31
        val next = if (isSlide) (my xor BIT[fIdx]) or BIT[tIdx] else my or BIT[tIdx]

        if (isSquareOnCell(next, tIdx)) return 100_000_000
        if (mv == killer0[ply]) return 1_200_000
        if (mv == killer1[ply]) return 900_000
        if (mv == cmv) return 700_000

        var r = 0
        val zIdx = if (isSlide) PAIR_TO_ZIDX[mv and 0x3ff].toInt() else tIdx
        if (isSlide && zIdx >= 0) r += hist[side * 625 + zIdx]

        val tBit = BIT[tIdx]
        val myCnt = Integer.bitCount(next)
        val occ = next or opp
        val nextLast = if (isSlide) zIdx else -1
        val badFrom = if (nextLast >= 0) nextLast % 25 else -1
        val badTo = if (nextLast >= 0) nextLast / 25 else -1

        fun scoreSq(s: Int) {
            val sq = SQUARES[s]
            if ((sq and opp) == 0) {
                val nc = Integer.bitCount(next and sq)
                val pc = Integer.bitCount(my and sq)
                r += (SHAPE_W[nc] - SHAPE_W[pc]) * 9
                if (nc == 3 && (sq and tBit) != 0) {
                    val miss = sq xor (next and sq)
                    if ((miss and occ) == 0) {
                        if (myCnt < 4) r += 1600
                        else {
                            val fr = Integer.numberOfTrailingZeros(next xor (next and sq))
                            val tm = Integer.numberOfTrailingZeros(miss)
                            if (ADJ_MAT[fr * 25 + tm] != 0.toByte() && !(fr == badFrom && tm == badTo)) r += 2600
                        }
                    }
                }
            } else if (Integer.bitCount(sq and opp) == 3 && (sq and my) == 0 && (sq and tBit) != 0) {
                r += 750
            }
        }

        var lo = if (isSlide) SQ_OF_CELL_LO[fIdx] or SQ_OF_CELL_LO[tIdx] else SQ_OF_CELL_LO[tIdx]
        while (lo != 0) {
            val s = Integer.numberOfTrailingZeros(lo)
            lo = lo and (lo - 1)
            scoreSq(s)
        }
        var hi = if (isSlide) SQ_OF_CELL_HI[fIdx] or SQ_OF_CELL_HI[tIdx] else SQ_OF_CELL_HI[tIdx]
        while (hi != 0) {
            val s = Integer.numberOfTrailingZeros(hi) + 25
            hi = hi and (hi - 1)
            scoreSq(s)
        }

        r += if (isSlide) (CELL_POS_BONUS[tIdx] - CELL_POS_BONUS[fIdx]) * 4 else PLACE_CELL_W[tIdx] * 6
        return r
    }

    private fun sortMoves(base: Int, count: Int) {
        for (i in 1 until count) {
            val vm = moveBuf[base + i]
            val vr = rankBuf[base + i]
            var j = i
            while (j > 0 && rankBuf[base + j - 1] < vr) {
                moveBuf[base + j] = moveBuf[base + j - 1]
                rankBuf[base + j] = rankBuf[base + j - 1]
                j--
            }
            moveBuf[base + j] = vm
            rankBuf[base + j] = vr
        }
    }

    private fun shouldStop(): Boolean {
        if (nodes >= nodeLimit) {
            cutoff = true
            return true
        }
        if (deadlineMs > 0L && (nodes and 1023) == 0 && System.currentTimeMillis() >= deadlineMs) {
            cutoff = true
            return true
        }
        return false
    }

    private fun doMoveInPlace(mv: Int): Boolean {
        val side = turn
        val zOff = side * 25
        val zlOff = side * 626
        val oldLast = if (side == 0) lastB else lastW

        if ((mv and MOVE_SLIDE) != 0) {
            val f = (mv shr 5) and 31
            val t = mv and 31
            val zIdx = PAIR_TO_ZIDX[mv and 0x3ff].toInt()
            if (side == 0) {
                black = (black xor BIT[f]) or BIT[t]
                lastB = zIdx
            } else {
                white = (white xor BIT[f]) or BIT[t]
                lastW = zIdx
            }
            hashHi = hashHi xor ZOB_HI[zOff + f] xor ZOB_HI[zOff + t] xor ZLAST_HI[zlOff + oldLast + 1] xor ZLAST_HI[zlOff + zIdx + 1] xor ZTURN_HI
            hashLo = hashLo xor ZOB_LO[zOff + f] xor ZOB_LO[zOff + t] xor ZLAST_LO[zlOff + oldLast + 1] xor ZLAST_LO[zlOff + zIdx + 1] xor ZTURN_LO
            turn = side xor 1
            return isSquareOnCell(if (side == 0) black else white, t)
        }

        val p = mv and 31
        if (side == 0) {
            black = black or BIT[p]
            lastB = -1
        } else {
            white = white or BIT[p]
            lastW = -1
        }
        hashHi = hashHi xor ZOB_HI[zOff + p] xor ZLAST_HI[zlOff + oldLast + 1] xor ZLAST_HI[zlOff] xor ZTURN_HI
        hashLo = hashLo xor ZOB_LO[zOff + p] xor ZLAST_LO[zlOff + oldLast + 1] xor ZLAST_LO[zlOff] xor ZTURN_LO
        turn = side xor 1
        return isSquareOnCell(if (side == 0) black else white, p)
    }

    private fun undoMoveInPlace(mv: Int, oldLast: Int, oldHi: Int, oldLo: Int) {
        val side = turn xor 1
        turn = side
        if ((mv and MOVE_SLIDE) != 0) {
            val f = (mv shr 5) and 31
            val t = mv and 31
            if (side == 0) {
                black = (black xor BIT[t]) or BIT[f]
                lastB = oldLast
            } else {
                white = (white xor BIT[t]) or BIT[f]
                lastW = oldLast
            }
        } else {
            val p = mv and 31
            if (side == 0) {
                black = black xor BIT[p]
                lastB = oldLast
            } else {
                white = white xor BIT[p]
                lastW = oldLast
            }
        }
        hashHi = oldHi
        hashLo = oldLo
    }

    private fun threatLeaf(ply: Int, oppHasThreat: Boolean): Int {
        if (!oppHasThreat) return evaluate()
        val base = ply * 32
        val count = genMoves(base)
        var best = -INF
        var defenses = 0
        for (i in 0 until count) {
            val mv = moveBuf[base + i]
            val oldHi = hashHi
            val oldLo = hashLo
            val oldLast = if (turn == 0) lastB else lastW
            val win = doMoveInPlace(mv)
            if (win) {
                undoMoveInPlace(mv, oldLast, oldHi, oldLo)
                return MATE - ply - 1
            }
            if (findWinningMove(turn) < 0) {
                defenses++
                val v = -evaluate()
                if (v > best) best = v
            }
            undoMoveInPlace(mv, oldLast, oldHi, oldLo)
        }
        return if (defenses == 0) -MATE + ply + 2 else best
    }

    private fun isRepetition(ply: Int): Boolean {
        if (ply < 4) return false
        val ch = hashHi
        val cl = hashLo
        var p = ply - 2
        while (p >= 0) {
            if (pathHashHi[p] == ch && pathHashLo[p] == cl) return true
            p -= 2
        }
        return false
    }

    private fun search(
        depthIn: Int, alphaIn: Int, beta: Int, ply: Int, allowNull: Boolean, extUsedIn: Int, prevOppLast: Int
    ): Int {
        nodes++
        if (shouldStop()) return 0
        if (ply > 0 && isRepetition(ply)) return 0
        if (findWinningMove(turn) >= 0) return MATE - ply - 1

        var depth = depthIn
        var extUsed = extUsedIn
        val oppThreat = findWinningMove(turn xor 1) >= 0
        if (oppThreat && extUsed < MAX_EXT && ply < MAX_PLY - 4) {
            depth++
            extUsed++
        }
        if (depth <= 0 || ply >= MAX_PLY - 2) return threatLeaf(ply, oppThreat)

        pathHashHi[ply] = hashHi
        pathHashLo[ply] = hashLo

        val slot = (hashHi xor hashLo) and TT_MASK
        var alpha = alphaIn
        var ttmove = -1
        val original = alpha
        if (ttGen[slot] != 0.toByte() && ttHashHi[slot] == hashHi && ttHashLo[slot] == hashLo) {
            ttmove = ttMove[slot].toInt() and 0xffff
            if (ttDepth[slot].toInt() >= depth) {
                ttHits++
                var tv = ttVal[slot]
                if (tv > MATEBOUND) tv -= ply
                else if (tv < -MATEBOUND) tv += ply
                val fl = ttFlag[slot].toInt()
                if (fl == FLAG_EXACT) return tv
                if (fl == FLAG_LOWER && tv >= beta) return tv
                if (fl == FLAG_UPPER && tv <= alpha) return tv
            }
        }

        if (allowNull && depth >= 4 && ply > 0 && !oppThreat && Integer.bitCount(black or white) == 8) {
            val oldHiN = hashHi
            val oldLoN = hashLo
            val oldTurnN = turn
            turn = turn xor 1
            hashHi = hashHi xor ZTURN_HI
            hashLo = hashLo xor ZTURN_LO
            val r = if (depth >= 7) 3 else 2
            val nv = -search(depth - 1 - r, -beta, -beta + 1, ply + 1, false, extUsed, -1)
            turn = oldTurnN
            hashHi = oldHiN
            hashLo = oldLoN
            if (cutoff) return 0
            if (nv >= beta && nv < MATEBOUND) return beta
        }

        val base = ply * 32
        val cnt = genMoves(base)
        if (cnt == 0) return -MATE + ply

        val cmv = counterMv[turn * 626 + (prevOppLast + 1)]
        for (i in 0 until cnt) {
            rankBuf[base + i] = rankMove(moveBuf[base + i], ttmove, ply, cmv)
        }
        sortMoves(base, cnt)

        var best = -INF
        var bestmove = moveBuf[base]
        val side = turn
        val oppBits = if (side == 0) white else black

        for (k in 0 until cnt) {
            val mv = moveBuf[base + k]
            val oldHi = hashHi
            val oldLo = hashLo
            val oldLast = if (side == 0) lastB else lastW
            val win = doMoveInPlace(mv)
            val curLast = if (side == 0) lastB else lastW
            var v: Int

            if (win) {
                v = MATE - ply - 1
            } else if (k == 0) {
                v = -search(depth - 1, -beta, -alpha, ply + 1, true, extUsed, curLast)
            } else {
                var red = 0
                if (depth >= 3 && k >= 3 && !oppThreat && mv != killer0[ply] && mv != killer1[ply] && mv != cmv && rankBuf[base + k] < 1000) {
                    val nextMy = if (side == 0) black else white
                    if (!moveCreatesThreat(nextMy, oppBits, black or white, mv and 31, Integer.bitCount(nextMy), curLast)) {
                        red = if (k >= 9 && depth >= 5) 2 else 1
                        if (red >= depth) red = depth - 1
                    }
                }
                if (red > 0) {
                    v = -search(depth - 1 - red, -alpha - 1, -alpha, ply + 1, true, extUsed, curLast)
                    if (!cutoff && v > alpha) {
                        v = -search(depth - 1, -alpha - 1, -alpha, ply + 1, true, extUsed, curLast)
                    }
                } else {
                    v = -search(depth - 1, -alpha - 1, -alpha, ply + 1, true, extUsed, curLast)
                }
                if (!cutoff && v > alpha && v < beta) {
                    v = -search(depth - 1, -beta, -alpha, ply + 1, true, extUsed, curLast)
                }
            }

            undoMoveInPlace(mv, oldLast, oldHi, oldLo)
            if (cutoff) return 0

            if (v > best) {
                best = v
                bestmove = mv
            }
            if (v > alpha) alpha = v
            if (alpha >= beta) {
                if ((mv and MOVE_SLIDE) != 0) {
                    val zIdx = PAIR_TO_ZIDX[mv and 0x3ff].toInt()
                    val hOff = side * 625
                    hist[hOff + zIdx] += depth * depth
                    if (hist[hOff + zIdx] > 1_000_000) {
                        for (hi in 0 until 625) hist[hOff + hi] /= 2
                    }
                }
                if (killer0[ply] != mv) {
                    killer1[ply] = killer0[ply]
                    killer0[ply] = mv
                }
                counterMv[side * 626 + (prevOppLast + 1)] = mv
                break
            }
        }

        if (
            ttGen[slot] != generation.toByte() ||
            (ttHashHi[slot] == hashHi && ttHashLo[slot] == hashLo) ||
            ttDepth[slot].toInt() <= depth ||
            (nodes and 7) == 0
        ) {
            var storeV = best
            if (storeV > MATEBOUND) storeV += ply
            else if (storeV < -MATEBOUND) storeV -= ply
            ttHashHi[slot] = hashHi
            ttHashLo[slot] = hashLo
            ttVal[slot] = storeV
            ttMove[slot] = bestmove.toShort()
            ttDepth[slot] = depth.toByte()
            ttFlag[slot] = (if (best <= original) FLAG_UPPER else if (best >= beta) FLAG_LOWER else FLAG_EXACT).toByte()
            ttGen[slot] = generation.toByte()
        }
        return best
    }

    private fun rootSearch(depth: Int, prevMove: Int, prevScore: Int): Pair<Int, Int> {
        val cnt = genMoves(0)
        if (cnt == 0) return -1 to -MATE

        pathHashHi[0] = hashHi
        pathHashLo[0] = hashLo

        var delta = ASP_DELTA
        var alpha = -INF
        var beta = INF
        if (depth >= 4 && prevScore > -MATEBOUND && prevScore < MATEBOUND) {
            alpha = prevScore - delta
            beta = prevScore + delta
        }

        while (true) {
            for (i in 0 until cnt) {
                rankBuf[i] = rankMove(moveBuf[i], prevMove, 0, -1)
            }
            sortMoves(0, cnt)

            var a = alpha
            var b = beta
            var best = -INF
            var bestmove = moveBuf[0]
            val side = turn

            for (k in 0 until cnt) {
                val mv = moveBuf[k]
                val oldHi = hashHi
                val oldLo = hashLo
                val oldLast = if (side == 0) lastB else lastW
                val win = doMoveInPlace(mv)
                val curLast = if (side == 0) lastB else lastW
                var v: Int
                if (win) {
                    v = MATE - 1
                } else if (k == 0) {
                    v = -search(depth - 1, -b, -a, 1, true, 0, curLast)
                } else {
                    v = -search(depth - 1, -a - 1, -a, 1, true, 0, curLast)
                    if (!cutoff && v > a && v < b) {
                        v = -search(depth - 1, -b, -a, 1, true, 0, curLast)
                    }
                }
                undoMoveInPlace(mv, oldLast, oldHi, oldLo)
                if (cutoff) return -1 to 0
                if (v > best) {
                    best = v
                    bestmove = mv
                }
                if (v > a) a = v
                if (a >= b) break
            }

            if (best <= alpha && alpha > -INF) {
                delta *= 2
                alpha = if (delta > 20_000) -INF else prevScore - delta
                continue
            }
            if (best >= beta && beta < INF) {
                delta *= 2
                beta = if (delta > 20_000) INF else prevScore + delta
                continue
            }
            return bestmove to best
        }
    }

    fun searchLimited(
        b: Int, w: Int, side: Int, lb: Int, lw: Int, ms: Long, maxNodes: Int, maxDepth: Int
    ): Int {
        setup(b, w, side, lb, lw)
        generation = (generation + 1) and 0x7f
        if (generation == 0) generation = 1
        killer0.fill(-1)
        killer1.fill(-1)

        val pieceCount = Integer.bitCount(b or w)
        val budgetDepth = if (maxDepth > 0) min(MAX_PLY - 4, maxDepth) else if (pieceCount < 8) 14 else 36
        nodeLimit = if (maxNodes > 0) maxNodes else 20_000_000
        val started = System.currentTimeMillis()
        val limit = when {
            ms < 0L -> 0L
            ms > 0L -> min(30_000L, ms)
            else -> 3_000L
        }
        deadlineMs = if (limit > 0L) started + limit else 0L

        nodes = 0
        ttHits = 0
        cutoff = false
        finishedDepth = 0
        finishedScore = 0

        val cnt = genMoves(0)
        if (cnt == 0) return -1
        val wm = findWinningMove(turn)
        if (wm >= 0) {
            finishedDepth = 1
            finishedScore = MATE - 1
            return wm
        }

        var best = moveBuf[0]
        var prevScore = 0
        for (depth in 1..budgetDepth) {
            val (nextMv, nextSc) = rootSearch(depth, best, prevScore)
            if (cutoff || nextMv < 0) break
            best = nextMv
            prevScore = nextSc
            finishedScore = nextSc
            finishedDepth = depth
            if (nextSc >= MATEBOUND || nextSc <= -MATEBOUND) break
            if (limit > 0L && System.currentTimeMillis() - started >= (limit * 9L) / 10L) break
        }
        return best
    }

    companion object {
        private const val TT_BITS = 19
        private const val TT_SIZE = 1 shl TT_BITS
        private const val TT_MASK = TT_SIZE - 1
        private const val MAX_PLY = 96
        private const val INF = 1_000_200
        private const val MATE = 1_000_000
        private const val MATEBOUND = 900_000
        private const val FLAG_EXACT = 0
        private const val FLAG_LOWER = 1
        private const val FLAG_UPPER = 2
        private const val ALLMASK = (1 shl 25) - 1
        private const val MOVE_SLIDE = 0x400
        private const val MAX_EXT = 4
        private const val ASP_DELTA = 52

        // 測定済み最強パラメータ（sqCell6_pair30_skr3: QDX3に32-16, StrongAIに25-21-2）
        private const val EVAL_DIST2_BONUS = 155
        private const val EVAL_BANNED_WIN_BONUS = 195
        private const val EVAL_OPP_PIN_BONUS = 34
        private const val EVAL_MOB_W = 3
        private const val EVAL_TRAP_PENALTY = 16
        private const val EVAL_COHESION = 4
        private const val EVAL_REACH3_MULT = 28
        private const val EVAL_IMMEDIATE_WIN = 2650
        private const val EVAL_DOUBLE_WIN = 900
        private const val EVAL_SQ_CELL_MULT = 6
        private const val EVAL_PAIR_BONUS = 30
        private const val EVAL_SKR_MULT = 3

        private val SHAPE_W = intArrayOf(0, 2, 18, 120, 0)
        private val PLACE_CELL_W = intArrayOf(
            4, 8, 10, 8, 4,
            8, 14, 16, 14, 8,
            10, 16, 20, 16, 10,
            8, 14, 16, 14, 8,
            4, 8, 10, 8, 4
        )
        private val CELL_POS_BONUS = intArrayOf(
            0, 2, 3, 2, 0,
            2, 6, 9, 6, 2,
            3, 9, 13, 9, 3,
            2, 6, 9, 6, 2,
            0, 2, 3, 2, 0
        )

        private val BIT = IntArray(25) { 1 shl it }
        private val ADJ_MASKS = IntArray(25)
        private val ADJ_MAT = ByteArray(25 * 25)
        private val CHEB_DIST = ByteArray(25 * 25)
        private val SQUARES = IntArray(50)
        private val SQ_OF_CELL_LO = IntArray(25)
        private val SQ_OF_CELL_HI = IntArray(25)
        private val CELL_SQ_WEIGHT = IntArray(25)
        private val PAIR_TO_ZIDX = ShortArray(1024) { -1 }

        private val ZOB_HI = IntArray(2 * 25)
        private val ZOB_LO = IntArray(2 * 25)
        private val ZLAST_HI = IntArray(2 * 626)
        private val ZLAST_LO = IntArray(2 * 626)
        private val ZTURN_HI: Int
        private val ZTURN_LO: Int

        init {
            for (i in 0 until 25) {
                val r = i / 5
                val c = i % 5
                var mask = 0
                for (j in 0 until 25) {
                    val d = max(abs(r - (j / 5)), abs(c - (j % 5)))
                    CHEB_DIST[i * 25 + j] = d.toByte()
                    if (d == 1) {
                        mask = mask or (1 shl j)
                        ADJ_MAT[i * 25 + j] = 1
                    }
                }
                ADJ_MASKS[i] = mask
            }
            for (f in 0 until 25) {
                for (t in 0 until 25) {
                    PAIR_TO_ZIDX[(f shl 5) or t] = (f * 25 + t).toShort()
                }
            }
            var sqCount = 0
            val seen = HashSet<Int>()
            for (a in 0 until 25) {
                for (b in a + 1 until 25) {
                    val ax = a % 5
                    val ay = a / 5
                    val dx = (b % 5) - ax
                    val dy = (b / 5) - ay
                    for (sg in intArrayOf(-1, 1)) {
                        val vx = sg * -dy
                        val vy = sg * dx
                        val xx = ax + vx
                        val yy = ay + vy
                        val xb = ax + dx + vx
                        val yb = ay + dy + vy
                        if (xx !in 0..4 || yy !in 0..4 || xb !in 0..4 || yb !in 0..4) continue
                        val sqMask = BIT[a] or BIT[b] or BIT[xx + yy * 5] or BIT[xb + yb * 5]
                        if (seen.add(sqMask) && sqCount < 50) {
                            val idx = sqCount++
                            SQUARES[idx] = sqMask
                            val tilted = dx != 0 && dy != 0
                            var tmp = sqMask
                            while (tmp != 0) {
                                val cell = Integer.numberOfTrailingZeros(tmp)
                                tmp = tmp and (tmp - 1)
                                CELL_SQ_WEIGHT[cell] += if (tilted) 3 else 4
                                if (idx < 25) SQ_OF_CELL_LO[cell] = SQ_OF_CELL_LO[cell] or (1 shl idx)
                                else SQ_OF_CELL_HI[cell] = SQ_OF_CELL_HI[cell] or (1 shl (idx - 25))
                            }
                        }
                    }
                }
            }
            require(sqCount == 50) { "Expected 50 squares, got $sqCount" }

            var seed = 0x51a7f3c9
            fun next32(): Int {
                var x = seed
                x = x xor (x shl 13)
                x = x xor (x ushr 17)
                x = x xor (x shl 5)
                seed = x
                return seed
            }
            for (p in 0 until 2) {
                for (c in 0 until 25) {
                    ZOB_HI[p * 25 + c] = next32()
                    ZOB_LO[p * 25 + c] = next32()
                }
                for (m in 0 until 626) {
                    ZLAST_HI[p * 626 + m] = next32()
                    ZLAST_LO[p * 626 + m] = next32()
                }
            }
            ZTURN_HI = next32()
            ZTURN_LO = next32()
        }
    }
}
