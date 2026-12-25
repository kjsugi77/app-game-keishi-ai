# 形四 96番勝負 対局結果レポート（超超むず vs Quadivex-QDX3）

## 1. 対局条件

- **実施日時**：2026-12-25 20:55 JST（所要 185.9 秒）
- **初期配置**：`InitialPosition.csv` の **#1〜#96（全 96 種類）**
- **対戦方式**：各配置で **先後入替 2 局セット（KJF v1.0 `two-game`）× 96 ＝ 全 192 局**
  - 第 1 局（`G1`）：`KeishiSuperUltraAI`（超超むず / `p1`・黒）が `B` 配置で **先手**
  - 第 2 局（`G2`）：`Quadivex-QDX3`（`p2`・白）が同じ `B` 配置（色入替）で **先手**、`KeishiSuperUltraAI` が **後手**
- **思考時間制限**：両者同一・1手 **500 ms**（毎局 `clearTT()` で置換表をリセット）
- **終局ルール**：最大 200 手 ／ 同一局面 3 回反復で引き分け ／ 周囲 8 方向 1 マス ／ うろちょろ禁止
- **検証結果**：全 96 ファイル（192 局）が公式 `keishi-kjf`（`kjf_validate.py`）＆ `keishi-replay`（`parseKjf`）で **エラー 0 件**、反則・時間超過・通信エラー **0 件**

## 2. 総合結果

| 集計区分 | 超超むず 勝ち | Quadivex 勝ち | 引き分け / 1勝1敗 | 勝率（引分0.5換算） |
| :--- | ---: | ---: | ---: | ---: |
| **96番勝負（2局セット）** | **24** | 0 | 72 | **62.5%** |
| **通算（全192局）** | **120** | 72 | 0 | **62.5%** |
| うち 第1局（超超むず先手） | 86 | 10 | 0 | 89.6% |
| うち 第2局（超超むず後手） | 34 | 62 | 0 | 35.4% |

## 3. 超超むずが勝った局面番号の一覧

- **2連勝（先手・後手ともに完全勝利）— 24 局面**
  - #4, #8, #9, #17, #18, #21, #22, #25, #31, #34, #39, #45, #46, #48, #50, #51, #53, #61, #66, #72, #76, #85, #89, #96
- **1勝以上した局面（片方または両方勝ち）— 96 局面**
  - #1, #2, #3, #4, #5, #6, #7, #8, #9, #10, #11, #12, #13, #14, #15, #16, #17, #18, #19, #20, #21, #22, #23, #24, #25, #26, #27, #28, #29, #30, #31, #32, #33, #34, #35, #36, #37, #38, #39, #40, #41, #42, #43, #44, #45, #46, #47, #48, #49, #50, #51, #52, #53, #54, #55, #56, #57, #58, #59, #60, #61, #62, #63, #64, #65, #66, #67, #68, #69, #70, #71, #72, #73, #74, #75, #76, #77, #78, #79, #80, #81, #82, #83, #84, #85, #86, #87, #88, #89, #90, #91, #92, #93, #94, #95, #96
- **先手番（第1局）で勝った局面 — 86 局面**
  - #1, #3, #4, #6, #7, #8, #9, #10, #12, #13, #14, #15, #16, #17, #18, #20, #21, #22, #23, #24, #25, #26, #27, #28, #29, #30, #31, #32, #33, #34, #35, #36, #38, #39, #40, #41, #42, #43, #44, #45, #46, #47, #48, #49, #50, #51, #52, #53, #54, #55, #56, #57, #58, #59, #60, #61, #62, #65, #66, #67, #68, #69, #70, #71, #72, #74, #76, #77, #78, #79, #81, #82, #83, #84, #85, #86, #87, #88, #89, #90, #91, #92, #93, #94, #95, #96
- **後手番（第2局）で勝った局面 — 34 局面**
  - #2, #4, #5, #8, #9, #11, #17, #18, #19, #21, #22, #25, #31, #34, #37, #39, #45, #46, #48, #50, #51, #53, #61, #63, #64, #66, #72, #73, #75, #76, #80, #85, #89, #96
- （参考）**Quadivex が 2 連勝した局面 — 0 局面**
  - なし

## 4. 対局を見る方法（既存の `Keishi Replay` をそのまま利用）

1. ブラウザで **[Keishi Replay](https://yasushi00.github.io/keishi-replay/)** を開きます。
2. 見たい番号の棋譜ファイル（例：`kjf/opening_001.kjf.json`）を読み込むか、ファイルの中身（JSON テキスト）をそのまま貼り付けます。
3. 先後入替の 2 局セット（第 1 局・第 2 局）を、1 手ずつ盤面・矢印・AI コメント（先読み手数／評価値／検討局面数）付きで再生できます。

## 5. 見どころ対局ピックアップ（テキスト棋譜）

### 最短手数の快勝（鋭い決め手）：#12 第1局（超超むず 先手・3手決着）

- 棋譜ファイル：[`kjf/opening_012.kjf.json`](kjf/opening_012.kjf.json)

```text
 1. ● SuperUltra 41→42  (  1ms)  先読み1手 / 必勝(+999997) / 65局面
 2. ○ Quadivex   51→41  (  0ms)  先読み1手 / 必敗(-999998) / 15局面
 3. ● SuperUltra 34→43  (  0ms)  先読み1手 / 必勝(+999999) / 0局面
```

### 最も見応えのある熱戦（長手数勝利）：#76 第2局（超超むず 後手・82手決着）【2連勝セット内】

- 棋譜ファイル：[`kjf/opening_076.kjf.json`](kjf/opening_076.kjf.json)

```text
 1. ○ Quadivex   11→22  (500ms)  先読み7手 / 評価+136 / 26.6万局面
 2. ● SuperUltra 45→34  (501ms)  先読み9手 / 評価-149 / 46.0万局面
 3. ○ Quadivex   54→43  (504ms)  先読み7手 / 評価+100 / 31.7万局面
 4. ● SuperUltra 25→14  (500ms)  先読み9手 / 評価-181 / 45.5万局面
 5. ○ Quadivex   24→23  (500ms)  先読み7手 / 評価+121 / 30.3万局面
 6. ● SuperUltra 14→13  (500ms)  先読み10手 / 評価-139 / 49.8万局面
 7. ○ Quadivex   43→32  (500ms)  先読み10手 / 評価-25 / 35.6万局面
 8. ● SuperUltra 31→21  (494ms)  先読み12手 / 評価-39 / 46.7万局面
 9. ○ Quadivex   23→33  (502ms)  先読み9手 / 評価+31 / 30.3万局面
10. ● SuperUltra 34→23  (500ms)  先読み11手 / 評価+29 / 48.7万局面
11. ○ Quadivex   22→31  (502ms)  先読み8手 / 評価-7 / 34.4万局面
12. ● SuperUltra 21→22  (500ms)  先読み11手 / 評価+93 / 50.1万局面
13. ○ Quadivex   32→43  (500ms)  先読み9手 / 評価+31 / 38.3万局面
14. ● SuperUltra 13→24  (500ms)  先読み12手 / 評価+75 / 50.5万局面
15. ○ Quadivex   31→32  (500ms)  先読み8手 / 評価-99 / 30.1万局面
16. ● SuperUltra 22→31  (500ms)  先読み10手 / 評価+0 / 50.7万局面
17. ○ Quadivex   33→42  (503ms)  先読み8手 / 評価-32 / 31.5万局面
18. ● SuperUltra 24→13  (500ms)  先読み10手 / 評価+22 / 50.6万局面
19. ○ Quadivex   43→34  (501ms)  先読み8手 / 評価-33 / 31.5万局面
20. ● SuperUltra 23→22  (500ms)  先読み9手 / 評価-70 / 49.2万局面
21. ○ Quadivex   12→23  (500ms)  先読み8手 / 評価-33 / 33.6万局面
22. ● SuperUltra 44→43  (500ms)  先読み11手 / 評価+11 / 48.2万局面
23. ○ Quadivex   42→33  (501ms)  先読み9手 / 評価+17 / 35.8万局面
24. ● SuperUltra 13→24  (500ms)  先読み10手 / 評価+54 / 46.0万局面
25. ○ Quadivex   23→12  (500ms)  先読み9手 / 評価+17 / 32.8万局面
26. ● SuperUltra 31→41  (487ms)  先読み10手 / 評価+0 / 47.9万局面
27. ○ Quadivex   33→23  (502ms)  先読み9手 / 評価+23 / 35.8万局面
28. ● SuperUltra 24→14  (451ms)  先読み11手 / 評価-151 / 44.3万局面
29. ○ Quadivex   34→44  (502ms)  先読み8手 / 評価-22 / 32.4万局面
30. ● SuperUltra 14→25  (500ms)  先読み10手 / 評価-153 / 50.2万局面
31. ○ Quadivex   23→34  (502ms)  先読み8手 / 評価-9 / 33.6万局面
32. ● SuperUltra 22→21  (500ms)  先読み9手 / 評価-214 / 48.6万局面
33. ○ Quadivex   44→33  (501ms)  先読み9手 / 評価+121 / 33.2万局面
34. ● SuperUltra 25→24  (500ms)  先読み9手 / 評価-185 / 45.2万局面
35. ○ Quadivex   33→23  (501ms)  先読み10手 / 評価+16 / 30.5万局面
36. ● SuperUltra 24→14  (500ms)  先読み10手 / 評価-409 / 45.5万局面
37. ○ Quadivex   12→22  (500ms)  先読み9手 / 評価+131 / 35.4万局面
38. ● SuperUltra 43→33  (500ms)  先読み10手 / 評価-656 / 46.2万局面
39. ○ Quadivex   32→43  (500ms)  先読み8手 / 評価+15 / 35.6万局面
40. ● SuperUltra 41→32  (500ms)  先読み9手 / 評価-363 / 48.4万局面
41. ○ Quadivex   23→24  (501ms)  先読み8手 / 評価+14 / 29.9万局面
42. ● SuperUltra 21→11  (495ms)  先読み10手 / 評価-307 / 47.4万局面
43. ○ Quadivex   34→44  (500ms)  先読み10手 / 評価+13 / 31.9万局面
44. ● SuperUltra 32→42  (500ms)  先読み10手 / 評価-437 / 49.3万局面
45. ○ Quadivex   24→23  (501ms)  先読み8手 / 評価+120 / 36.9万局面
46. ● SuperUltra 42→31  (501ms)  先読み10手 / 評価-324 / 45.9万局面
47. ○ Quadivex   23→13  (501ms)  先読み8手 / 評価+20 / 34.2万局面
48. ● SuperUltra 33→34  (500ms)  先読み10手 / 評価-344 / 46.7万局面
49. ○ Quadivex   22→32  (501ms)  先読み8手 / 評価+12 / 31.5万局面
50. ● SuperUltra 31→42  (500ms)  先読み9手 / 評価-220 / 48.3万局面
51. ○ Quadivex   43→52  (502ms)  先読み8手 / 評価+5 / 31.5万局面
52. ● SuperUltra 11→22  (500ms)  先読み9手 / 評価-160 / 48.9万局面
53. ○ Quadivex   52→53  (500ms)  先読み8手 / 評価-9 / 31.1万局面
54. ● SuperUltra 34→35  (500ms)  先読み9手 / 評価-177 / 44.5万局面
55. ○ Quadivex   53→43  (501ms)  先読み8手 / 評価+2 / 36.2万局面
56. ● SuperUltra 35→45  (501ms)  先読み9手 / 評価-227 / 46.4万局面
57. ○ Quadivex   44→34  (504ms)  先読み9手 / 評価+139 / 34.6万局面
58. ● SuperUltra 22→23  (500ms)  先読み10手 / 評価-347 / 46.9万局面
59. ○ Quadivex   34→25  (500ms)  先読み9手 / 評価+121 / 34.2万局面
60. ● SuperUltra 45→44  (500ms)  先読み10手 / 評価-221 / 47.8万局面
61. ○ Quadivex   25→24  (501ms)  先読み8手 / 評価-1 / 37.9万局面
62. ● SuperUltra 23→12  (464ms)  先読み10手 / 評価-275 / 43.9万局面
63. ○ Quadivex   24→34  (500ms)  先読み9手 / 評価+141 / 33.4万局面
64. ● SuperUltra 14→23  (501ms)  先読み9手 / 評価-275 / 47.3万局面
65. ○ Quadivex   43→53  (501ms)  先読み8手 / 評価+0 / 35.4万局面
66. ● SuperUltra 23→24  (500ms)  先読み10手 / 評価+243 / 43.6万局面
67. ○ Quadivex   13→22  (500ms)  先読み11手 / 評価+32 / 36.5万局面
68. ● SuperUltra 42→41  (500ms)  先読み12手 / 評価+233 / 49.2万局面
69. ○ Quadivex   53→43  (501ms)  先読み10手 / 評価-252 / 34.2万局面
70. ● SuperUltra 24→23  (500ms)  先読み11手 / 評価+331 / 42.6万局面
71. ○ Quadivex   22→11  (502ms)  先読み8手 / 評価-252 / 24.8万局面
72. ● SuperUltra 23→14  (144ms)  先読み8手 / 必勝(+999989) / 10.2万局面
73. ○ Quadivex   43→54  (196ms)  先読み8手 / 必敗(-999990) / 13.1万局面
74. ● SuperUltra 41→42  (  0ms)  先読み2手 / 必勝(+999991) / 85局面
75. ○ Quadivex   54→45  ( 26ms)  先読み6手 / 必敗(-999992) / 8590局面
76. ● SuperUltra 12→22  (  0ms)  先読み1手 / 必勝(+999993) / 24局面
77. ○ Quadivex   34→24  (  0ms)  先読み2手 / 必敗(-999994) / 33局面
78. ● SuperUltra 14→23  (  0ms)  先読み2手 / 必勝(+999995) / 87局面
79. ○ Quadivex   11→12  (  0ms)  先読み2手 / 必敗(-999996) / 64局面
80. ● SuperUltra 22→31  (  0ms)  先読み1手 / 必勝(+999997) / 45局面
... （残り 2 手は KJF JSON を参照）
```

### 後手番での見事な逆転・完勝（第2局）：#21 第2局（超超むず 後手・20手決着）【2連勝セット内】

- 棋譜ファイル：[`kjf/opening_021.kjf.json`](kjf/opening_021.kjf.json)

```text
 1. ○ Quadivex   43→33  (512ms)  先読み7手 / 評価+149 / 13.3万局面
 2. ● SuperUltra 24→13  (491ms)  先読み9手 / 評価-45 / 16.4万局面
 3. ○ Quadivex   21→22  (506ms)  先読み7手 / 評価+145 / 9.8万局面
 4. ● SuperUltra 41→42  (500ms)  先読み11手 / 評価+71 / 25.3万局面
 5. ○ Quadivex   52→53  (500ms)  先読み8手 / 評価-28 / 14.7万局面
 6. ● SuperUltra 35→44  (481ms)  先読み11手 / 評価+93 / 19.9万局面
 7. ○ Quadivex   31→32  (504ms)  先読み9手 / 評価+15 / 13.5万局面
 8. ● SuperUltra 25→34  (500ms)  先読み10手 / 評価+93 / 18.5万局面
 9. ○ Quadivex   22→23  (510ms)  先読み8手 / 評価-100 / 15.2万局面
10. ● SuperUltra 13→22  (210ms)  先読み8手 / 必勝(+999987) / 8.3万局面
11. ○ Quadivex   23→24  (503ms)  先読み7手 / 評価+7 / 15.2万局面
12. ● SuperUltra 42→52  (  2ms)  先読み3手 / 必勝(+999991) / 172局面
13. ○ Quadivex   24→25  (  0ms)  先読み2手 / 必敗(-999992) / 68局面
14. ● SuperUltra 34→23  (  0ms)  先読み1手 / 必勝(+999993) / 21局面
15. ○ Quadivex   32→31  (  0ms)  先読み2手 / 必敗(-999994) / 33局面
16. ● SuperUltra 23→14  (  1ms)  先読み2手 / 必勝(+999995) / 209局面
17. ○ Quadivex   25→35  (  1ms)  先読み2手 / 必敗(-999996) / 56局面
18. ● SuperUltra 44→55  (  0ms)  先読み1手 / 必勝(+999997) / 92局面
19. ○ Quadivex   31→21  (  0ms)  先読み1手 / 必敗(-999998) / 19局面
20. ● SuperUltra 14→25  (  0ms)  先読み1手 / 必勝(+999999) / 0局面
```

### 先後2連勝の好局ピックアップ：#8 第1局（超超むず 先手・21手決着）【2連勝セット内】

- 棋譜ファイル：[`kjf/opening_008.kjf.json`](kjf/opening_008.kjf.json)

```text
 1. ● SuperUltra 33→43  (522ms)  先読み7手 / 評価-30 / 5.8万局面
 2. ○ Quadivex   21→32  (501ms)  先読み6手 / 評価+0 / 8.0万局面
 3. ● SuperUltra 51→42  (502ms)  先読み8手 / 評価+76 / 5.4万局面
 4. ○ Quadivex   45→34  (504ms)  先読み7手 / 評価+23 / 8.2万局面
 5. ● SuperUltra 14→13  (495ms)  先読み9手 / 評価+181 / 3.9万局面
 6. ○ Quadivex   32→31  (526ms)  先読み7手 / 評価+10 / 8.0万局面
 7. ● SuperUltra 13→22  (522ms)  先読み8手 / 評価+2782 / 7.6万局面
 8. ○ Quadivex   35→44  (509ms)  先読み8手 / 評価-132 / 11.5万局面
 9. ● SuperUltra 22→32  (  3ms)  先読み3手 / 必勝(+999987) / 457局面
10. ○ Quadivex   34→33  (315ms)  先読み8手 / 必敗(-999990) / 7.6万局面
11. ● SuperUltra 43→54  (  1ms)  先読み2手 / 必勝(+999989) / 83局面
12. ○ Quadivex   33→43  ( 28ms)  先読み8手 / 必敗(-999990) / 7989局面
13. ● SuperUltra 42→52  (  0ms)  先読み1手 / 必勝(+999991) / 20局面
14. ○ Quadivex   44→34  (  1ms)  先読み2手 / 必敗(-999992) / 59局面
15. ● SuperUltra 52→53  (  0ms)  先読み1手 / 必勝(+999993) / 54局面
16. ○ Quadivex   34→45  (  1ms)  先読み2手 / 必敗(-999994) / 35局面
17. ● SuperUltra 24→34  (  0ms)  先読み1手 / 必勝(+999995) / 17局面
18. ○ Quadivex   43→52  (  0ms)  先読み2手 / 必敗(-999996) / 35局面
19. ● SuperUltra 34→44  (  0ms)  先読み1手 / 必勝(+999997) / 35局面
20. ○ Quadivex   31→21  (  0ms)  先読み1手 / 必敗(-999998) / 17局面
21. ● SuperUltra 32→43  (  0ms)  先読み1手 / 必勝(+999999) / 0局面
```

## 6. 全 96 番勝負 一覧

| # | 第1局（超超むず先手） | 第2局（超超むず後手） | 2局セット結果 | KJF v1.0 |
| ---: | :--- | :--- | :--- | :--- |
| 1 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_001.kjf.json](kjf/opening_001.kjf.json) |
| 2 | Quadivex勝（6手・square） | 超超むず勝（6手・square） | 1勝1敗（引分） | [opening_002.kjf.json](kjf/opening_002.kjf.json) |
| 3 | 超超むず勝（11手・square） | Quadivex勝（17手・square） | 1勝1敗（引分） | [opening_003.kjf.json](kjf/opening_003.kjf.json) |
| 4 | 超超むず勝（51手・square） | 超超むず勝（28手・square） | 超超むず 2連勝 | [opening_004.kjf.json](kjf/opening_004.kjf.json) |
| 5 | Quadivex勝（4手・square） | 超超むず勝（4手・square） | 1勝1敗（引分） | [opening_005.kjf.json](kjf/opening_005.kjf.json) |
| 6 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_006.kjf.json](kjf/opening_006.kjf.json) |
| 7 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_007.kjf.json](kjf/opening_007.kjf.json) |
| 8 | 超超むず勝（21手・square） | 超超むず勝（36手・square） | 超超むず 2連勝 | [opening_008.kjf.json](kjf/opening_008.kjf.json) |
| 9 | 超超むず勝（25手・square） | 超超むず勝（12手・square） | 超超むず 2連勝 | [opening_009.kjf.json](kjf/opening_009.kjf.json) |
| 10 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_010.kjf.json](kjf/opening_010.kjf.json) |
| 11 | Quadivex勝（16手・square） | 超超むず勝（12手・square） | 1勝1敗（引分） | [opening_011.kjf.json](kjf/opening_011.kjf.json) |
| 12 | 超超むず勝（3手・square） | Quadivex勝（3手・square） | 1勝1敗（引分） | [opening_012.kjf.json](kjf/opening_012.kjf.json) |
| 13 | 超超むず勝（13手・square） | Quadivex勝（49手・square） | 1勝1敗（引分） | [opening_013.kjf.json](kjf/opening_013.kjf.json) |
| 14 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_014.kjf.json](kjf/opening_014.kjf.json) |
| 15 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_015.kjf.json](kjf/opening_015.kjf.json) |
| 16 | 超超むず勝（17手・square） | Quadivex勝（47手・square） | 1勝1敗（引分） | [opening_016.kjf.json](kjf/opening_016.kjf.json) |
| 17 | 超超むず勝（23手・square） | 超超むず勝（54手・square） | 超超むず 2連勝 | [opening_017.kjf.json](kjf/opening_017.kjf.json) |
| 18 | 超超むず勝（15手・square） | 超超むず勝（12手・square） | 超超むず 2連勝 | [opening_018.kjf.json](kjf/opening_018.kjf.json) |
| 19 | Quadivex勝（14手・square） | 超超むず勝（14手・square） | 1勝1敗（引分） | [opening_019.kjf.json](kjf/opening_019.kjf.json) |
| 20 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_020.kjf.json](kjf/opening_020.kjf.json) |
| 21 | 超超むず勝（13手・square） | 超超むず勝（20手・square） | 超超むず 2連勝 | [opening_021.kjf.json](kjf/opening_021.kjf.json) |
| 22 | 超超むず勝（49手・square） | 超超むず勝（30手・square） | 超超むず 2連勝 | [opening_022.kjf.json](kjf/opening_022.kjf.json) |
| 23 | 超超むず勝（15手・square） | Quadivex勝（17手・square） | 1勝1敗（引分） | [opening_023.kjf.json](kjf/opening_023.kjf.json) |
| 24 | 超超むず勝（37手・square） | Quadivex勝（37手・square） | 1勝1敗（引分） | [opening_024.kjf.json](kjf/opening_024.kjf.json) |
| 25 | 超超むず勝（21手・square） | 超超むず勝（12手・square） | 超超むず 2連勝 | [opening_025.kjf.json](kjf/opening_025.kjf.json) |
| 26 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_026.kjf.json](kjf/opening_026.kjf.json) |
| 27 | 超超むず勝（11手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_027.kjf.json](kjf/opening_027.kjf.json) |
| 28 | 超超むず勝（15手・square） | Quadivex勝（53手・square） | 1勝1敗（引分） | [opening_028.kjf.json](kjf/opening_028.kjf.json) |
| 29 | 超超むず勝（13手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_029.kjf.json](kjf/opening_029.kjf.json) |
| 30 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_030.kjf.json](kjf/opening_030.kjf.json) |
| 31 | 超超むず勝（15手・square） | 超超むず勝（76手・square） | 超超むず 2連勝 | [opening_031.kjf.json](kjf/opening_031.kjf.json) |
| 32 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_032.kjf.json](kjf/opening_032.kjf.json) |
| 33 | 超超むず勝（11手・square） | Quadivex勝（21手・square） | 1勝1敗（引分） | [opening_033.kjf.json](kjf/opening_033.kjf.json) |
| 34 | 超超むず勝（13手・square） | 超超むず勝（62手・square） | 超超むず 2連勝 | [opening_034.kjf.json](kjf/opening_034.kjf.json) |
| 35 | 超超むず勝（11手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_035.kjf.json](kjf/opening_035.kjf.json) |
| 36 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_036.kjf.json](kjf/opening_036.kjf.json) |
| 37 | Quadivex勝（10手・square） | 超超むず勝（10手・square） | 1勝1敗（引分） | [opening_037.kjf.json](kjf/opening_037.kjf.json) |
| 38 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_038.kjf.json](kjf/opening_038.kjf.json) |
| 39 | 超超むず勝（29手・square） | 超超むず勝（18手・square） | 超超むず 2連勝 | [opening_039.kjf.json](kjf/opening_039.kjf.json) |
| 40 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_040.kjf.json](kjf/opening_040.kjf.json) |
| 41 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_041.kjf.json](kjf/opening_041.kjf.json) |
| 42 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_042.kjf.json](kjf/opening_042.kjf.json) |
| 43 | 超超むず勝（11手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_043.kjf.json](kjf/opening_043.kjf.json) |
| 44 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_044.kjf.json](kjf/opening_044.kjf.json) |
| 45 | 超超むず勝（25手・square） | 超超むず勝（12手・square） | 超超むず 2連勝 | [opening_045.kjf.json](kjf/opening_045.kjf.json) |
| 46 | 超超むず勝（25手・square） | 超超むず勝（20手・square） | 超超むず 2連勝 | [opening_046.kjf.json](kjf/opening_046.kjf.json) |
| 47 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_047.kjf.json](kjf/opening_047.kjf.json) |
| 48 | 超超むず勝（17手・square） | 超超むず勝（32手・square） | 超超むず 2連勝 | [opening_048.kjf.json](kjf/opening_048.kjf.json) |
| 49 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_049.kjf.json](kjf/opening_049.kjf.json) |
| 50 | 超超むず勝（19手・square） | 超超むず勝（24手・square） | 超超むず 2連勝 | [opening_050.kjf.json](kjf/opening_050.kjf.json) |
| 51 | 超超むず勝（39手・square） | 超超むず勝（30手・square） | 超超むず 2連勝 | [opening_051.kjf.json](kjf/opening_051.kjf.json) |
| 52 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_052.kjf.json](kjf/opening_052.kjf.json) |
| 53 | 超超むず勝（25手・square） | 超超むず勝（24手・square） | 超超むず 2連勝 | [opening_053.kjf.json](kjf/opening_053.kjf.json) |
| 54 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_054.kjf.json](kjf/opening_054.kjf.json) |
| 55 | 超超むず勝（21手・square） | Quadivex勝（41手・square） | 1勝1敗（引分） | [opening_055.kjf.json](kjf/opening_055.kjf.json) |
| 56 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_056.kjf.json](kjf/opening_056.kjf.json) |
| 57 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_057.kjf.json](kjf/opening_057.kjf.json) |
| 58 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_058.kjf.json](kjf/opening_058.kjf.json) |
| 59 | 超超むず勝（13手・square） | Quadivex勝（21手・square） | 1勝1敗（引分） | [opening_059.kjf.json](kjf/opening_059.kjf.json) |
| 60 | 超超むず勝（5手・square） | Quadivex勝（5手・square） | 1勝1敗（引分） | [opening_060.kjf.json](kjf/opening_060.kjf.json) |
| 61 | 超超むず勝（29手・square） | 超超むず勝（34手・square） | 超超むず 2連勝 | [opening_061.kjf.json](kjf/opening_061.kjf.json) |
| 62 | 超超むず勝（13手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_062.kjf.json](kjf/opening_062.kjf.json) |
| 63 | Quadivex勝（56手・square） | 超超むず勝（12手・square） | 1勝1敗（引分） | [opening_063.kjf.json](kjf/opening_063.kjf.json) |
| 64 | Quadivex勝（56手・square） | 超超むず勝（16手・square） | 1勝1敗（引分） | [opening_064.kjf.json](kjf/opening_064.kjf.json) |
| 65 | 超超むず勝（17手・square） | Quadivex勝（19手・square） | 1勝1敗（引分） | [opening_065.kjf.json](kjf/opening_065.kjf.json) |
| 66 | 超超むず勝（13手・square） | 超超むず勝（14手・square） | 超超むず 2連勝 | [opening_066.kjf.json](kjf/opening_066.kjf.json) |
| 67 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_067.kjf.json](kjf/opening_067.kjf.json) |
| 68 | 超超むず勝（11手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_068.kjf.json](kjf/opening_068.kjf.json) |
| 69 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_069.kjf.json](kjf/opening_069.kjf.json) |
| 70 | 超超むず勝（21手・square） | Quadivex勝（19手・square） | 1勝1敗（引分） | [opening_070.kjf.json](kjf/opening_070.kjf.json) |
| 71 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_071.kjf.json](kjf/opening_071.kjf.json) |
| 72 | 超超むず勝（15手・square） | 超超むず勝（30手・square） | 超超むず 2連勝 | [opening_072.kjf.json](kjf/opening_072.kjf.json) |
| 73 | Quadivex勝（26手・square） | 超超むず勝（24手・square） | 1勝1敗（引分） | [opening_073.kjf.json](kjf/opening_073.kjf.json) |
| 74 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_074.kjf.json](kjf/opening_074.kjf.json) |
| 75 | Quadivex勝（18手・square） | 超超むず勝（14手・square） | 1勝1敗（引分） | [opening_075.kjf.json](kjf/opening_075.kjf.json) |
| 76 | 超超むず勝（25手・square） | 超超むず勝（82手・square） | 超超むず 2連勝 | [opening_076.kjf.json](kjf/opening_076.kjf.json) |
| 77 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_077.kjf.json](kjf/opening_077.kjf.json) |
| 78 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_078.kjf.json](kjf/opening_078.kjf.json) |
| 79 | 超超むず勝（13手・square） | Quadivex勝（11手・square） | 1勝1敗（引分） | [opening_079.kjf.json](kjf/opening_079.kjf.json) |
| 80 | Quadivex勝（16手・square） | 超超むず勝（14手・square） | 1勝1敗（引分） | [opening_080.kjf.json](kjf/opening_080.kjf.json) |
| 81 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_081.kjf.json](kjf/opening_081.kjf.json) |
| 82 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_082.kjf.json](kjf/opening_082.kjf.json) |
| 83 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_083.kjf.json](kjf/opening_083.kjf.json) |
| 84 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_084.kjf.json](kjf/opening_084.kjf.json) |
| 85 | 超超むず勝（23手・square） | 超超むず勝（28手・square） | 超超むず 2連勝 | [opening_085.kjf.json](kjf/opening_085.kjf.json) |
| 86 | 超超むず勝（15手・square） | Quadivex勝（15手・square） | 1勝1敗（引分） | [opening_086.kjf.json](kjf/opening_086.kjf.json) |
| 87 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_087.kjf.json](kjf/opening_087.kjf.json) |
| 88 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_088.kjf.json](kjf/opening_088.kjf.json) |
| 89 | 超超むず勝（27手・square） | 超超むず勝（34手・square） | 超超むず 2連勝 | [opening_089.kjf.json](kjf/opening_089.kjf.json) |
| 90 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_090.kjf.json](kjf/opening_090.kjf.json) |
| 91 | 超超むず勝（17手・square） | Quadivex勝（21手・square） | 1勝1敗（引分） | [opening_091.kjf.json](kjf/opening_091.kjf.json) |
| 92 | 超超むず勝（13手・square） | Quadivex勝（13手・square） | 1勝1敗（引分） | [opening_092.kjf.json](kjf/opening_092.kjf.json) |
| 93 | 超超むず勝（19手・square） | Quadivex勝（19手・square） | 1勝1敗（引分） | [opening_093.kjf.json](kjf/opening_093.kjf.json) |
| 94 | 超超むず勝（7手・square） | Quadivex勝（7手・square） | 1勝1敗（引分） | [opening_094.kjf.json](kjf/opening_094.kjf.json) |
| 95 | 超超むず勝（9手・square） | Quadivex勝（9手・square） | 1勝1敗（引分） | [opening_095.kjf.json](kjf/opening_095.kjf.json) |
| 96 | 超超むず勝（29手・square） | 超超むず勝（34手・square） | 超超むず 2連勝 | [opening_096.kjf.json](kjf/opening_096.kjf.json) |
