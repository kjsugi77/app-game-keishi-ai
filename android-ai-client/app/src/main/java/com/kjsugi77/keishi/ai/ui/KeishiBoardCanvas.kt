package com.kjsugi77.keishi.ai.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kjsugi77.keishi.ai.engine.Coord
import com.kjsugi77.keishi.ai.engine.KeishiAiEngine
import com.kjsugi77.keishi.ai.engine.KeishiMove
import com.kjsugi77.keishi.ai.engine.MatchSnapshot
import com.kjsugi77.keishi.ai.engine.ThinkTask
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

/**
 * 5×5 形四ライブ盤面（KJF座標 1〜5・直前移動矢印・勝利正方形・人間タップ操作対応）
 */
@Composable
fun KeishiBoardCanvas(
    match: MatchSnapshot?,
    pendingHumanTask: ThinkTask?,
    selectedPiece: Coord?,
    onCellTap: (Coord) -> Unit,
    modifier: Modifier = Modifier
) {
    val legalTargets: Set<Coord> = if (pendingHumanTask != null) {
        val legal = KeishiAiEngine.getLegalMoves(pendingHumanTask)
        when (pendingHumanTask.phase) {
            "place" -> legal.filterIsInstance<KeishiMove.Place>().map { it.to }.toSet()
            else -> if (selectedPiece != null) {
                legal.filterIsInstance<KeishiMove.Slide>().filter { it.from == selectedPiece }.map { it.to }.toSet()
            } else {
                emptySet()
            }
        }
    } else {
        emptySet()
    }

    BoxWithConstraints(modifier = modifier) {
        val axisW = 20.dp
        val boardSize = (maxWidth - axisW).coerceAtLeast(120.dp)

        Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            // 横軸ラベル (1..5)
            Row(modifier = Modifier.width(boardSize + axisW).padding(start = axisW, bottom = 2.dp)) {
                for (x in 1..5) {
                    Text(
                        text = x.toString(),
                        modifier = Modifier.weight(1f),
                        textAlign = TextAlign.Center,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF475569)
                    )
                }
            }

            Row(
                modifier = Modifier.width(boardSize + axisW).height(boardSize),
                verticalAlignment = Alignment.CenterVertically
            ) {
                // 縦軸ラベル (1..5) — 盤面と完全に同じ高さにして各マスの中心と一致させる
                Column(
                    modifier = Modifier
                        .width(axisW)
                        .height(boardSize),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    for (y in 1..5) {
                        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                            Text(
                                text = y.toString(),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFF475569)
                            )
                        }
                    }
                }

                // 5x5盤面本体
                Box(
                    modifier = Modifier
                        .size(boardSize)
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color(0xFFF5EFE2))
                        .border(2.dp, Color(0xFF475569), RoundedCornerShape(8.dp))
                        .pointerInput(pendingHumanTask, selectedPiece) {
                            detectTapGestures { offset ->
                                val col = ((offset.x / size.width) * 5f).toInt().coerceIn(0, 4)
                                val row = ((offset.y / size.height) * 5f).toInt().coerceIn(0, 4)
                                onCellTap(Coord(row, col))
                            }
                        }
                ) {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val cellW = size.width / 5f
                    val cellH = size.height / 5f

                    fun centerOf(c: Coord): Offset = Offset(c.col * cellW + cellW / 2f, c.row * cellH + cellH / 2f)

                    // 1. 直前手・選択・勝利セルハイライト
                    val lastMove = match?.lastMove?.move
                    if (lastMove is KeishiMove.Slide) {
                        drawRect(
                            color = Color(0xD9FEF3C7),
                            topLeft = Offset(lastMove.from.col * cellW, lastMove.from.row * cellH),
                            size = androidx.compose.ui.geometry.Size(cellW, cellH)
                        )
                        drawRect(
                            color = Color(0xE6FDE68A),
                            topLeft = Offset(lastMove.to.col * cellW, lastMove.to.row * cellH),
                            size = androidx.compose.ui.geometry.Size(cellW, cellH)
                        )
                    } else if (lastMove is KeishiMove.Place) {
                        drawRect(
                            color = Color(0xE6FDE68A),
                            topLeft = Offset(lastMove.to.col * cellW, lastMove.to.row * cellH),
                            size = androidx.compose.ui.geometry.Size(cellW, cellH)
                        )
                    }

                    if (selectedPiece != null) {
                        drawRect(
                            color = Color(0xCCBFDBFE),
                            topLeft = Offset(selectedPiece.col * cellW, selectedPiece.row * cellH),
                            size = androidx.compose.ui.geometry.Size(cellW, cellH)
                        )
                    }

                    match?.winningSquare?.forEach { v ->
                        drawRect(
                            color = Color(0xCC86EFAC),
                            topLeft = Offset(v.col * cellW, v.row * cellH),
                            size = androidx.compose.ui.geometry.Size(cellW, cellH)
                        )
                    }

                    // 2. 格子線
                    for (i in 1..4) {
                        drawLine(Color(0xFFCBD5E1), Offset(i * cellW, 0f), Offset(i * cellW, size.height), strokeWidth = 2f)
                        drawLine(Color(0xFFCBD5E1), Offset(0f, i * cellH), Offset(size.width, i * cellH), strokeWidth = 2f)
                    }

                    // 3. 人間操作時の合法ターゲットマーカー
                    for (t in legalTargets) {
                        drawCircle(
                            color = Color(0x992563EB),
                            radius = cellW * 0.16f,
                            center = centerOf(t)
                        )
                    }

                    // 4. 勝利正方形ポリゴン
                    val winVerts = match?.winningSquare
                    if (winVerts != null && winVerts.size == 4) {
                        val path = Path().apply {
                            val p0 = centerOf(winVerts[0])
                            moveTo(p0.x, p0.y)
                            for (k in 1..3) {
                                val pk = centerOf(winVerts[k])
                                lineTo(pk.x, pk.y)
                            }
                            close()
                        }
                        drawPath(path, color = Color(0x2816A34A))
                        drawPath(path, color = Color(0xFF16A34A), style = Stroke(width = 8f, join = StrokeJoin.Round))
                    }

                    // 5. 直前移動矢印
                    if (lastMove is KeishiMove.Slide) {
                        val p1 = centerOf(lastMove.from)
                        val p2 = centerOf(lastMove.to)
                        drawLine(
                            color = Color(0xFFD97706),
                            start = p1,
                            end = p2,
                            strokeWidth = 6f,
                            cap = StrokeCap.Round
                        )
                        val angle = atan2((p2.y - p1.y).toDouble(), (p2.x - p1.x).toDouble())
                        val headLen = cellW * 0.24f
                        val a1 = angle - Math.PI * 0.82
                        val a2 = angle + Math.PI * 0.82
                        drawLine(
                            color = Color(0xFFD97706),
                            start = p2,
                            end = Offset(p2.x + (cos(a1) * headLen).toFloat(), p2.y + (sin(a1) * headLen).toFloat()),
                            strokeWidth = 6f,
                            cap = StrokeCap.Round
                        )
                        drawLine(
                            color = Color(0xFFD97706),
                            start = p2,
                            end = Offset(p2.x + (cos(a2) * headLen).toFloat(), p2.y + (sin(a2) * headLen).toFloat()),
                            strokeWidth = 6f,
                            cap = StrokeCap.Round
                        )
                    }

                    // 6. コマ描画（番号 1..4 付き）
                    val radius = cellW * 0.36f
                    val textPaintBlack = android.graphics.Paint().apply {
                        color = android.graphics.Color.parseColor("#E2E8F0")
                        textAlign = android.graphics.Paint.Align.CENTER
                        textSize = cellW * 0.34f
                        isFakeBoldText = true
                        isAntiAlias = true
                    }
                    val textPaintWhite = android.graphics.Paint().apply {
                        color = android.graphics.Color.parseColor("#1E3A8A")
                        textAlign = android.graphics.Paint.Align.CENTER
                        textSize = cellW * 0.34f
                        isFakeBoldText = true
                        isAntiAlias = true
                    }

                    match?.blackPieces?.forEachIndexed { idx, coord ->
                        val c = centerOf(coord)
                        drawCircle(Color(0xFF0F172A), radius = radius, center = c)
                        drawCircle(Color(0xFF334155), radius = radius, center = c, style = Stroke(width = 3f))
                        drawContext.canvas.nativeCanvas.drawText(
                            (idx + 1).toString(),
                            c.x,
                            c.y - (textPaintBlack.descent() + textPaintBlack.ascent()) / 2f,
                            textPaintBlack
                        )
                    }

                    match?.whitePieces?.forEachIndexed { idx, coord ->
                        val c = centerOf(coord)
                        drawCircle(Color(0xFFFFFFFF), radius = radius, center = c)
                        drawCircle(Color(0xFF1D4ED8), radius = radius, center = c, style = Stroke(width = 4.5f))
                        drawContext.canvas.nativeCanvas.drawText(
                            (idx + 1).toString(),
                            c.x,
                            c.y - (textPaintWhite.descent() + textPaintWhite.ascent()) / 2f,
                            textPaintWhite
                        )
                    }
                }
            }
        }
        }
    }
}
