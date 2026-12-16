package com.kjsugi77.keishi.ai

import android.app.Application
import com.kjsugi77.keishi.ai.ui.ArenaController

/**
 * 画面回転・ウィンドウサイズ変更・一時的な画面再生成で接続状態やポーリングが途切れないよう
 * ArenaController を Application スコープで保持する。
 */
class KeishiAiApplication : Application() {
    val arenaController: ArenaController by lazy {
        ArenaController(applicationContext)
    }
}
