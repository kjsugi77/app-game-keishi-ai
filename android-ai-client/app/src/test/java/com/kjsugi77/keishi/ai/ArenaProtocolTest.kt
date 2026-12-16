package com.kjsugi77.keishi.ai

import com.kjsugi77.keishi.ai.engine.AiProfile
import com.kjsugi77.keishi.ai.engine.Coord
import com.kjsugi77.keishi.ai.engine.KeishiMove
import com.kjsugi77.keishi.ai.engine.MoveChoice
import com.kjsugi77.keishi.ai.engine.PieceColor
import com.kjsugi77.keishi.ai.network.ArenaApiClient
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArenaProtocolTest {

    @Test
    fun registerAndSubmitMovePayloadsMatchProtocolV1() {
        val reg = ArenaApiClient.buildRegisterPayload(
            clientId = "and-1234",
            name = "MyAndroidAI",
            author = "Tester",
            version = "1.0.0",
            profile = AiProfile.ULTRA
        )
        assertEquals("keishi-ai-http", reg.getString("protocol"))
        assertEquals("1.0", reg.getString("protocolVersion"))
        assertEquals("client_register", reg.getString("action"))
        assertEquals("and-1234", reg.getString("clientId"))
        assertEquals("ultra", reg.getString("aiProfile"))

        val sub = ArenaApiClient.buildSubmitMovePayload(
            clientId = "and-1234",
            matchId = "20261213-001",
            ply = 9,
            choice = MoveChoice(KeishiMove.Slide(Coord(0, 1), Coord(1, 2)), 120L, "テスト")
        )
        assertEquals("client_submit_move", sub.getString("action"))
        assertEquals("move", sub.getJSONObject("move").getString("type"))
        assertEquals(0, sub.getJSONObject("move").getJSONArray("from").getInt(0))
        assertEquals(1, sub.getJSONObject("move").getJSONArray("from").getInt(1))
        assertEquals(1, sub.getJSONObject("move").getJSONArray("to").getInt(0))
        assertEquals(2, sub.getJSONObject("move").getJSONArray("to").getInt(1))
    }

    @Test
    fun parsePollResponseParsesPendingTaskAndMatchSnapshot() {
        val sampleJson = """
            {
              "ok": true,
              "hasMatch": true,
              "myColor": "black",
              "isMyTurn": true,
              "pendingTask": {
                "protocol": "keishi-ai-http",
                "protocolVersion": "1.0",
                "action": "think",
                "matchId": "20261213-002",
                "mode": "standard",
                "ply": 9,
                "maxPly": 200,
                "turn": "black",
                "phase": "move",
                "timeLimitMs": 10000,
                "board": [
                  [null, "black", null, null, null],
                  [null, null, "white", null, "black"],
                  [null, "white", null, null, null],
                  ["black", null, null, null, "white"],
                  ["white", null, null, "black", null]
                ],
                "pieces": {
                  "black": [[0, 1], [1, 4], [3, 0], [4, 3]],
                  "white": [[1, 2], [2, 1], [3, 4], [4, 0]]
                },
                "lastMoveByPlayer": {
                  "black": { "from": [3, 1], "to": [3, 0] },
                  "white": { "from": [2, 2], "to": [2, 1] }
                },
                "forbiddenReturn": { "from": [3, 0], "to": [3, 1] }
              },
              "match": {
                "hasMatch": true,
                "matchId": "20261213-002",
                "mode": "standard",
                "status": "playing",
                "ply": 8,
                "maxPly": 200,
                "turn": "black",
                "phase": "move",
                "players": {
                  "black": { "name": "MyAndroidAI" },
                  "white": { "name": "SampleRandomAI" }
                },
                "pieces": {
                  "black": [[0, 1], [1, 4], [3, 0], [4, 3]],
                  "white": [[1, 2], [2, 1], [3, 4], [4, 0]]
                },
                "winner": null,
                "reason": null
              }
            }
        """.trimIndent()

        val parsed = ArenaApiClient.parsePollResponse(JSONObject(sampleJson), 88L)
        assertTrue(parsed.ok)
        assertTrue(parsed.hasMatch)
        assertTrue(parsed.isMyTurn)
        assertEquals(PieceColor.BLACK, parsed.myColor)
        assertNotNull(parsed.pendingTask)
        assertEquals(9, parsed.pendingTask!!.ply)
        assertEquals(Coord(3, 0), parsed.pendingTask!!.forbiddenReturn!!.from)
        assertEquals(Coord(3, 1), parsed.pendingTask!!.forbiddenReturn!!.to)
        assertNotNull(parsed.match)
        assertEquals("MyAndroidAI", parsed.match!!.blackName)
    }
}
