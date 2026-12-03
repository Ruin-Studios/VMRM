# Ruin Blocks

Ruin Blocks API を使う Mod 向けに、**New** に 3 つの種類を追加します。Mod Resources プロジェクトでだけ表示されます。

| 種類 | ビルダー | 作られるテクスチャ |
| --- | --- | --- |
| Ruin Block | `simpleBlock` | 16×16 を 1 枚、または側面・上面・下面の 3 枚 |
| Ruin Continuous | `continuousCube` | 本体 16×16、`_border` (16−2t)×t、`_corner` / `_outer_corner` / `_flat_corner` t×t、バリエーション 16×16 |
| Ruin Flat | `flatBlock` | シート (16w)×(16h)、線パターンは 64×64、アイテム用 16×16 |

## 使い方

1. **New** を開き、上の種類から Ruin Block / Ruin Continuous / Ruin Flat を選ぶ
2. id・英語名・日本語名・クリエイティブグループと各設定を入れる
3. 下のコードをコピーして、Mod の `registry` の登録処理に貼る
4. **+** で足りないテクスチャを作る（同じパスのものがあればそのまま使う）

その後 `./gradlew :mod:runData` を実行すると、ブロックステート・モデル・翻訳などが生成されます。

## AI から使う

MCP で VMRM に接続した AI は `ruin_block` ツールを使えます。種類・id・各設定を渡すと、登録コードと必要なテクスチャ（パス・サイズ・あるかどうか）を返します。`create: true` で足りないテクスチャを空の状態で作ります。

## メモ

- t は縁の太さ（`continuousCube` の size）です。縁と角のテクスチャは描画時にその大きさへ引き伸ばされます。
- customModel・fence・connectedModel・stackableModel はモデルの作業が中心なので、まだ対応していません。
