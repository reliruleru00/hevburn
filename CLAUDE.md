# CLAUDE.md

このファイルは、Claude Code (claude.ai/code) がこのリポジトリのコードを扱う際のガイドです。

## 概要

ゲーム「ヘブンバーンズレッド」のファン製ツールサイト（https://www.hbr-tool.com/ で公開）の**開発用リポジトリ**。ダメージ計算機、ターンシミュレーター（コード上では SP/OD と呼ぶ）、スタイルチェッカー、アーツ一覧、キャラ管理を備える。UI テキストとコードコメントは日本語。バックエンドのない Create React App プロジェクト（React 19、react-router-dom 7、Tailwind 3）で、ユーザーデータはすべて `localStorage` に保存する。

### 開発用と本番用のリポジトリ

- このリポジトリ（`react-app`、remote は `reliruleru00/hevburn`）が開発用で、`src` の正本。
- 本番用は隣のフォルダ `../damage-calculator`（remote は `hbr-tool/damage-calculator`）。**本番用のフォルダでは作業しない。**
- `sync-src.ps1` は、このリポジトリの `src` を本番用の `src` へ `robocopy /MIR` でミラーする。本番側にしかないファイルは削除される。コピーの前に `scripts/date-change-log.js` で、未公開の更新履歴の日付を今日にする。同期されるのは `src` だけで、`package.json`、`public`、CLAUDE.md などは同期されない。

## コマンド

- `npm start`: http://localhost:3000 で開発サーバーを起動
- `npm run build`: `build/` に本番ビルドを出力
- `npm run deploy`: ビルド後、`gh-pages` で `build/` を GitHub Pages に公開する。公開先は `package.json` の `homepage`（https://reliruleru00.github.io/hevburn）で、本番サイトではない。
- `npm test`: CRA/Jest のテストランナー。現在リポジトリにテストファイルはない。Jest では `require.context` が使えないため、`utils/const` などを読み込むテストでは `jest.mock("assets/attribute", () => ({}))` と `jest.mock("assets/teamlogo", () => ({}))` が必要。
- `node scripts/export-data.js [--check] [名前...]`: ローカルの PostgreSQL から `src/data` のマスタを出力する（`postgres.xlsm`・`enemy.xlsm`・`calendar.xlsm` の出力マクロと同じ形式）。名前（例: `skillList`）を省くと全件、`--check` は書き込まずに今のファイルとの差だけ表示する。DB のデータを変えたら、出力ファイルを直接編集せずにこれで出力し、`git diff` で差分を確認する。出力の前に整合性チェック（`CHECKS`: 同じ ID の行の食い違い、参照切れ、条件の番号、`name_add` の NULL、`source_id` の空欄と重複、`const.js` の ID と名前）を行い、問題があれば何も書き込まずに終わる。`ability` と `skill_passive` は 1 テーブルに複数の効果の行を持ち、主キーは ID と `item_no`（0 からの連番、出力の並び順）。列を足すときは `postgres.xlsm` の同名シートにも足す（マクロの「総入替」はシートの列で全件入れ直すため）。出力する列や並び順を変えるときは、マクロ側の SQL とずれないよう注意する。キャラ（`charaData`）は `character_name` から出力する（出力マクロはないのでこのスクリプトだけ。`public/js/chara_data.js` は別のコピーで、出力の対象外）。敵（`enemyList`）も、DP・HP を `enemy_gauge` から `gauges` にまとめるので、このスクリプトだけで出力する（`enemy.xlsm` の旧出力ボタンは止めてある）。`scoreData`（全回に共通のターン倍率だけを手で書く）、`changeLog` は対象外。
- `node scripts/enemy-group.js`: 敵の選択の 2 段目の区分を、`enemy` の `group_name`（入力用。`enemy.xlsm` の enemy シートの列）から、`enemy_group` と `enemy` の `group_no` に変換する（実行するたびに作り直し、番号は enemy_class ごとに、区分の中でいちばん小さい `enemy_class_no` の順）。`group_name` を変えたあとと、`enemy.xlsm` の「総入替」のあと（`group_no` が空欄に戻る）に実行する。変換し忘れは `export-data.js` の出力前のチェックで止まる。同じ enemy_class の敵は、区分をすべて入れるか、すべて空欄にする。
- `node scripts/import-dimension.js [--check|--refresh|--offline]`: 恒星掃戦線の中央のボス（終焉を告げる邂逅）を、hbr.quest の `latest.json` の `dimension` から DB に入れる。ボスは enemy_class 8 の 1 体にまとめ（同じボスのほかの行は消す）、難易度（C〜X と EX1〜`EX_MAX`）を `enemy_level`・`enemy_level_gauge` に、初期値（`DEFAULT_LEVEL`、X）の値を `enemy`・`enemy_gauge` に入れる。元データにない EX の値は、サイトと同じく前後の難易度（EX11 以降は EX7 と EX99）から直線で計算する。`latest.json` の取得は 1 日 1 回まで（`scripts/.cache/`、確認日は `state.json` の `latestCheckedAt`）。開催が変わったら実行し、`export-data.js` で出力して、`enemy.xlsm` の enemy・enemy_gauge シートを DB に合わせる（「全取得」。古いままだと「総入替」で消した行が戻る）。
- `node scripts/import-score.js [--check|--refresh|--offline] [回の番号...]`: スコアアタックを、hbr.quest の `score_attack.json`（全回。開催中の回は `latest.json` の `score.sa` にもある）から DB に入れる。番号を省くと、DB にある回（enemy_class 6 の `sub_no`）と開催中の回。1 回を敵 1 体にし、難易度（EX、Lv40〜Lv21。初期値は Lv40）を `enemy_level`・`enemy_level_gauge` に、Lv40 の値を `enemy`・`enemy_gauge` に、ボーナスを `bonus` に入れる。**グレード（`grade`）の名前と効果は利用者が手で入れる**（サイトのグレード名は正しくない）ので書き換えず、グレードのない回だけ仮の名前・効果なし（`grade_none` 1）で入れる。EX のグレードは全回共通の `score_attack_no` 900。元データの変換と違う値を使うものは `KNOWN_RESIST` に理由を付けて入れる。`score_attack.json`（約 6MB）は、`latest.json` の `score.ud` が前に取得したとき（`state.json` の `scoreAttackDate`）より新しいときだけ取得し直す。新しい回が始まったら実行し、`export-data.js` で `enemyList`・`scoreBonus`・`scoreGrade` を出力して、`enemy.xlsm` の enemy・enemy_gauge・bonus シートを DB に合わせる。
- `node scripts/check-source.js [--refresh|--offline]`: DB の `character_style`・`skill_list`・`skill_attack`・`skill_effect` を元データ（hbr.quest）と照合し、違いを表示する（書き換えはしない）。新しいスタイルを入れたあとや、ゲームのアップデートのあとに実行する。元データは `scripts/.cache/`（git の対象外）に保存し、サイトの更新日（`latest.json`）が新しくなったときだけ取得し直す。更新日の確認は 1 日 1 回までで、`--refresh` を付けると確認し直す。違っていてよいものは、スクリプト内の `KNOWN_STYLE`・`KNOWN_SKILL`・`KNOWN_MISSING_SKILL`・`KNOWN_ATTACK`・`KNOWN_EFFECT` に理由を付けて入れる。アビリティは照合しない。
- Lint: ESLint（`react-app` 設定）が `npm start` と `npm run build` の中で実行される。単独の lint スクリプトはない。

ソースファイルは UTF-8 で日本語を含む。Windows PowerShell 5.1 では `-Encoding utf8` なしの `Get-Content` だと文字化けするため、読み込みと検索はファイルツールを使うこと。コミットメッセージは日本語の短い要約（例: `破壊率修正`、`タクティクス概ねOK`）。

## アーキテクチャ

**ルーティング**: [src/App.js](src/App.js) は `HashRouter` を使うため、URL は `/#/damage` のような形になる。各ルートは `src/pages/` の薄いラッパーに対応し、実際の UI は `src/components/<機能>/` にある:
- `/damage` → `components/dmgCalc/`（ダメージ計算機）
- `/simulator` → `components/spodSim/`（ターン制バトルシミュレーター）
- `/checker` → `components/styleChecker/`
- `/artslist` → `components/artsList/`
- `/management` → 旧来の静的ページ `public/chara_mgmt.html` の iframe。このページは `public/js/*.js` と `public/css/*` を使い、キャラデータも `public/js/chara_data.js` に独自のコピーを持っていて、React アプリとは独立している。

**インポート**: `jsconfig.json` で `baseUrl: "src"` を設定しているため、インポートは `src` からの絶対パスで書く（例: `import skillList from "data/skillList"`、`"utils/common"`、`"components/StyleListProvider"`）。jsconfig にある `@components`/`@data`/`@utils` エイリアスは CRA の webpack 設定に反映されて**いない**ので使わないこと。

**ゲームマスターデータ**（`src/data/*.js`）: JSON 風オブジェクトの巨大なフラット配列で、それぞれ default export されている。外部ソースから生成またはエクスポートしたものと思われる。編集は通常、行の追加か変更になる。各行は数値 ID で互いを参照する:
- `styleList`（`style_id`、`chara_id`、`ability*` の各 ID、`element`、`role`）
- `skillList`（`skill_id`、`chara_id`/`style_id`）は `skillAttack`、`skillEffect` を引くキーになる
- `abilityList`/`abilityEffect`、`passiveList`/`passiveEffect`、`resonanceList`/`resonanceEffect`
- `enemyList` と、スコア関連データ（`scoreData`、`scoreBonus`、`scoreGrade`）

数値 enum の意味（バフ種別、効果タイプ、属性/物理コード、アビリティ ID、敵クラス）は [src/utils/const.js](src/utils/const.js) にある。物理・属性コードの画像キー（`TYPE_PHYSICAL`/`TYPE_ELEMENT`）と表示名（`PHYSICAL_NAME`/`ELEMENT_NAME`）もここにあり、ダメージ計算機とシミュレーターで共通。敵の耐性欄の 1 マスは共通部品 `components/EnemyResistCell.jsx`（スタイルは common.css）。`getStyleData` や `getEnemyInfo` などの検索ヘルパーは [src/utils/common.js](src/utils/common.js) にある。これらのヘルパーは初回アクセス時に Map の索引を作って使い回すため、**実行時にマスタ配列へ行を追加・削除したり、キー項目（ID）を書き換えたりしないこと**。マスタの行オブジェクトはそのまま返るので、受け取った行を書き換える場合はコピーしてから行う。

**条件（`conditions` / `conditions_value`）**: 番号と名前は DB の `condition_kind`（`postgres.xlsm` の同名シート）で管理する。文字列で書かず、シミュレーターで判定できない条件も番号を付けて登録する（`sim_judge` を「未対応」にする）。%・人数・レベルなどの値は番号を分けず `conditions_value` に入れ、同じ意味の番号を 2 つ作らない。番号を足すときは `condition_kind` と `const.js` の `CONDITIONS` の両方に足す（`const_name` を合わせる。出力時に照合する）。シミュレーターの判定は `logic/check.js` の `judgmentCondition` で、判定処理がない番号は満たす扱い。スキルでは利用者の選択で判定する条件（破壊率、確率、DP など）は、アビリティでは選択できないので `ABILITY_SELECT_CONDITIONS` で扱いを決めている。ダメージ計算機は、`conditions` があるアビリティをチェックで外せるようにするので、判定できない条件でも空欄にしないこと。

**アビリティ ID（`ability_id`）**: hbr.quest の `https://master.hbr.quest/v1/styles.json` にある `5700xxxx` の番号（`category` が `Passive` の `id`。`label` と 1 対 1）をそのまま使う。`passives.json` や同じファイルにある `1001xxxxx` などの `id` はスタイルごとの番号なので使わない。元データにないもの（律動(バースト)、鬼神、神威、指揮行動、ギアスロット）は `90000001` からの連番にする。番号に発動タイミングなどの意味は持たせない。1 つのアビリティが人数などで複数の番号に分かれているもの（スペシャルタッグ、集う火花）は、いちばん小さい番号の 1 件にまとめている。ID は `character_style` の `ability*` 列のほか、条件 20（`HAS_ABILITY`）の `conditions_value`、`const.js`、`spodSim/const.js` の `CONSTRAINTS_ABILITY` でも使う。`postgres.xlsm` のマクロはセルの表示文字を読むので、ID の列の幅を 8 桁より狭くしないこと。

**スタイルとスキルの ID**: `style_id`・`skill_id` は独自の連番で、利用者の保存データ（`localStorage`、共有 URL）に入っているため、付け替えないこと。hbr.quest の番号は `source_id` に持つ（`character_style` は重複不可。`skill_list` は、属性の切り替えなどで行を分けたスキルが同じ番号を共有する。通常攻撃など元データにないものは空欄）。行を足すときは `source_id` も入れる（出力時に空欄と重複を調べる。行を分けて番号を共有するときは `export-data.js` の `SHARED_SKILL_SOURCE` に足す）。元データの番号は行と 1 対 1 でなく、共有 URL も読めなくなるので、`style_id`・`skill_id` を元データの番号に置き換えない（2026-12-13 に検討済み）。コードで特定のスキルを扱うときは番号を直接書かず、`const.js` の `SKILL_ID`（タクティクスのスタイルは `TACTICS_STYLE_ID`）に足し、コメントを DB の名前と同じにする（出力時に照合する）。`skill_list` の `style_id` は習得元のスタイルで、0 にするのは習得元がないもの（マスター・オーブ・共通行動）だけ。**どのスタイルで使えるかは `style_id` ではなく `skill_kind` で決まる**ので、判定は `utils/common.js` の `canUseSkill` を使う（`skillAttack`・`skillEffect` の行は `getSkillData(skill_id)` を渡す）。`skill_kind` は、通常 0（同じキャラの全スタイル）、EX(専用) 1（習得元だけ）、EX(ジェネライズ) 2（同じキャラの全スタイル。`max_lv` は元データ +3、強化後の「+」は +7）、通常(専用) 3（習得元だけ。元データの `is_restricted` が 1）、マスター 5（同じキャラの全スタイル）、オーブ 7・共通行動 9（全員。`chara_id` も 0）。`skill_attribute` は行動の種類（通常攻撃、没入など）だけに使い、普通のスキルは空欄。条件で消費SPが減るスキルは、満たしたときの消費SPを `reduced_cost` に、条件を `conditions` に入れる（半減も -5 も減ったあとの値を入れる）。軽快やアビリティの消費SPダウンは、`reduced_cost` に対して効く。オーブかどうかなどスキルの種類は、`skill_id` の範囲ではなく `skill_kind` で判定する（`utils/common.js` の `isOrbSkill` など）。`skill_element` は没入（`skill_attribute` 6）で付く属性だけに使い、ほかは 0 にする（出力時に調べる。攻撃やバフの属性は `skill_attack`・`skill_effect` の列に入れる）。

**効果の列（`effect_type`〜`effect_turn`）**: 列の使い方は `postgres.xlsm` の各シート（`skill_effect`、`ability`、`skill_passive`、`resonance`、`buff_kind`）の見出しセルのメモに記録している。同じ列名でも表によって意味が違うものがある（`effect_count` は、連撃では Hit 数、`ability` のそれ以外の効果ではターン数などの記録で、計算には使わない。`resonance` の `effect_limit_0`〜`4` は上限ではなく限界突破の段階ごとの効果量）。`ability` の `first_only` は、名前と違って「出撃中に発動できる回数」（1: 1 回だけ、5: 5 回まで、空欄: 制限なし）。`const.js` の `EFFECT`・`EFFECT_VALUE` に番号を足したり、列の使い方を変えたりしたら、このメモも直す。

**スキルの攻撃と効果（`skill_attack`・`skill_effect`）**: 使わない値は 0 ではなく空欄にする（文字列の列は空文字）。固定の効果量は `effect_size` だけに入れ、`min_power`・`max_power`・`param_limit` はステータスで変わるものだけに使う（デバフは固定でもこちらに入れる）。条件で攻撃が変わるスキルは `skill_attack` の行を分けて `conditions` に条件を入れる（`name_add` の表示だけにしない）。シミュレーターは、条件を満たす行のうち最後のもの、なければ条件のない行を使う（`check.js` の `getSkillIdToAttackInfo`）。攻撃スキルに付いているバフの順番は `attack_timing`（1: 攻撃前、2: 攻撃後）で、攻撃を強くするバフ（出力スクリプトの `ATTACK_TIMING_BUFF`）には必ず入れる。どの攻撃に効くかは `skill_id` と条件で決まるので、攻撃の ID は持たない。DP回復（`effect_type` 13）は、`effect_no` が種類（空欄: 通常、1: 継続、2: 復活、3: 与ダメージの割合）、`effect_limit` が上限突破の %。シミュレーターは DP を計算しないので、ログに出すだけ。自身がネガティブのときの御祈祷オーバーヒートは、威力は元データのまま、条件 50（値 38）の行で攻撃力を半分にする（`damage.js`）。

**敵の DP・HP（ゲージ）**: DB の `enemy_gauge`（`enemy.xlsm` の同名シート）に、敵ごとに削る順（`gauge_no` 1 が最初）で 1 行ずつ持つ。`gauge_kind` は 1: DP、2: HP（`const.js` の `GAUGE_KIND`）で、最後は HP にする。DP のない敵は HP の行だけ、複数 HP の敵は HP の行を並べる。すべての敵にゲージを入れる（出力時に調べる）。`enemyList` には `gauges: [{ kind, value }, …]`（削る順）として出力する（`enemy` の `max_dp`・`max_hp` の列は移行後に削除した）。Eシールドは `enemy` の `e_shield` に回数を、`e_shield_element_1`〜`5`（火〜闇）に減らせる属性（1）を持つ。DP とは併用されず、残っている間も HP は削れるが、破壊率は増えない。属性が合う攻撃か、Eシールド属性無視の攻撃（`gauge.js` の `canReduceEShield`。スキルは裂斬・アトミックフレア、アビリティは無差別な殺人鬼）が、1 Hit（連撃を含む）ごとに 1 減らす。ダメージ計算機では `state.gaugeRate`（`gauges` と同じ並びの残り %）と `state.eShieldRest`（Eシールドの残り。画面では HP の上に 0～最大値のスライダーで出し、アイコンは `parts/EShieldIcons.jsx`）で状態を持ち、操作は `logic/gauge.js` の関数で行う。1 回の攻撃で削れるのは、今のゲージと次のゲージまでで、HP を削っているときは次の HP に進まない（`getReachableGaugeIndex`）。スコアタグレードの DP・HP の補正は `getGaugeMax` で、表示と計算の両方にかかる。難易度を持つ敵（DB の `enemy_level`。`enemyList` の `levels`）は、コンテンツ情報に難易度の選択欄を出し（`contents/LevelSetting.jsx`。スコアアタックは週のタブの横で、ターン数は予測スコアの欄で選ぶ。名前が `EX<数字>` の難易度は選択欄では「EX」の 1 つにまとめ、EX を選んだときだけ右のスライダーで数字を選ぶ）、選ぶと防御値、DP・HP、破壊係数、破壊率上限がその難易度の値に置き換わる（`state.enemyLevel`、`utils/enemy.js` の `applyEnemyLevel`）。難易度ごとの DP・HP は `enemy_level_gauge`（`enemy_gauge` と同じ形。`levels[].gauges`）に持ち、ゲージの種類の並びは `enemy_gauge` とそろえる（画面は難易度を変えてもゲージの数を変えない）。`enemy_level` の `destruction`・`destruction_limit` は、空欄ならマスタの値。マスタの行（`enemy`・`enemy_gauge`）は初期値の難易度（`is_default` が 1）と同じ値にする（出力時に調べる）。

**スコアアタック（enemy_class 6）**: 1 回を敵 1 体（`sub_no` が回の番号）にし、Lv21〜40 と EX を難易度で切り替える（2026-12 にスコアタEX の enemy_class 16 をまとめた。旧スコアタEX の n 番目は #(99 + n) の EX で、`localStorage` とシミュレーターの保存データは `utils/enemy.js` の `convertOldScoreAttackEx` で読み替える）。予測スコアの値（`level_bonus` 難易度スコア、`damage_limit` ダメージ上限、`damage_rate` ダメージ係数、`no_break_bonus` ノーブレイクボーナス）も `enemy_level` に持つ（スコアアタックの難易度にだけ入れる。出力時に調べる）。EX の難易度は `is_ex` が 1 で、`isScoreAttackEx`（`utils/enemy.js`）で判定し、OD5 まで（`damage.js` の倍率、`OtherSetting` の選択肢）、グレードは共通の 900、ノーブレイクボーナスなし、ターン倍率は `scoreData.js` の `EX_TURN_BONUS`。ボーナスは EX も同じ回のもの。シミュレーターは詳細設定の `scoreEx`（敵情報の欄の EX のチェック）で、EX の難易度の値と OD ゲージの上限 500% を使う（`logic/init.js`）。

**敵の選択（`components/EnemySelect.jsx`）**: ダメージ計算機とシミュレーターで共通。選択中の敵のボタンを押すと、`components/ModalEnemySelect.jsx` のモーダルが開く（1 段目はコンテンツ（`ENEMY_CLASS_OPTIONS`）、2 段目は `enemyList` の `group_no`・`group_name`。区分のないコンテンツは 2 段目を出さない。敵名の検索はすべてのコンテンツが対象）。PC は 1 段目を左の縦の一覧、スマホ（640px 未満）は上のタブにし、ほかは同じ形にしている。スタイルは `assets/styles/enemySelect.css`。

前に選んだ敵（`localStorage` の `enemy_class`・`enemy_select`）がマスタにないときは、同じコンテンツの最初の敵、コンテンツもなければ異時層の 1 体目で開く（ダメージ計算機は `enemyStateReducer.js` の `getInitialEnemyData`、シミュレーターは `SpodSimulation.jsx`）。敵をまとめたり消したりしたときは、この扱いになる。

**敵の自由入力（enemy_class 99）**: 自由入力の敵は「保存」ボタン（`components/EnemySelect.jsx`）で `localStorage` の `free_enemy_<n>` に保存し、同時に `updateEnemyStatus` で `enemyList` の該当行に反映する。起動時は `DamageCalculation` の初期化処理で `loadSavedFreeEnemies()`（`utils/enemy.js`）を呼び、保存済みの値をマスタに反映してから初期の敵を読み込む（2026-12 より前の保存データの `max_dp`・`max_hp` は、ここで `gauges` に変換する）。マスタに書き込んでよいのはこの 2 か所だけ。画面での編集（`dmgCalc/contents/EnemyArea.jsx`）は state 上の新しいオブジェクトに対して行い、保存しないまま敵を切り替えた場合は編集内容を破棄する仕様。

**パーティ状態の共有**: [src/components/StyleListProvider.jsx](src/components/StyleListProvider.jsx) は React コンテキスト（`useStyleList()`）。これでコンテンツを包んでいるのは `DmgCalcPage` と `SpodSimPage` のみで、それぞれ別インスタンスなので、2 つのページは `localStorage` 経由でのみ部隊状態を共有する。コンテキストは選択中の部隊（6 人）と、任意のサブ部隊を保持し、`localStorage` を直接読み書きする:
- `troops_<n>_<i>`: スロット i のスタイル ID、`troops_<n>_name`: 部隊名
- `select_troops`: 選択中の部隊
- `style_<styleId>`: スタイルごとのステータスと装備を、カンマ区切りの位置依存リストで保持する。後方互換性のためフィールド順が重要なので、新しいフィールドは必ず末尾に追加すること。
- `exclusion_<styleId>`: 除外したスキル

`setLastUpdatedIndex(index)` は「次の styleList 更新が確定したあとに、そのスロットを保存する」という保存予約（実際の書き込みは 500ms まとめて遅らせ、`loadStyle` の前・Provider が外れるとき・`pagehide` で必ず書き出す）。呼び出し側は `setStyleList` と同じイベント内で呼んでよい（スキル選択モーダルのように、`setStyleList` の直後に呼ぶ側の closure の styleList が古いままのケースがあるため、イベントハンドラ内で直接 `saveStyle` しないこと）。

**ダメージ計算機**（`components/dmgCalc/`）: `DamageCalculation.jsx` が状態を持つ最上位コンポーネントで、敵まわりの reducer と初期値は `enemyStateReducer.js` にある。画面の部品は領域ごとのサブフォルダに置く: `chara/`（キャラステータス、その他設定）、`attack/`（攻撃スキル選択とスキル詳細）、`buff/`（バフ・アビリティ・パッシブ・共鳴）、`contents/`（敵選択、高難度・スコアアタック設定）、`result/`（ダメージ結果、予想スコア）、`parts/`（数値入力やグラフなどの共通部品）。同じフォルダ内は相対パス、フォルダをまたぐときは `components/dmgCalc/...` の絶対パスでインポートする。純粋な計算処理は `dmgCalc/logic/` にあり、依存は一方向（循環させないこと）:
- `member.js`: 部隊・メンバーの検索（`getCharaIdToMember` など）
- `abilityEffect.js`: アビリティ・パッシブ・共鳴のループと条件判定
- `status.js`: ステータス計算（`getStatus` など）
- `effectSize.js`: バフ・デバフの効果量（`getEffectSize`、`getResistDownEffectSize` など）
- `gauge.js`: 敵の DP・HP のゲージ（残りの計算、今削っているゲージ、`gaugeRate` の変更）
- `damage.js`: ダメージ計算（`getDamageResult`、`getSkillPower` など）
- `buffCandidates.js`: バフ・アビリティ・パッシブ・共鳴の候補の生成（`getAttackUpBuffs` など）
- `buffSettings.js`: バフ設定マップの構築（`buildBuffSettingMap` など）
- `buffSelection.js`: バフキーと最適バフの選択（`getBuffKey`、`getBestBuffKeys` など）

破壊率の上限: `state.maxDamageRate` は敵の上限（グレードの補正込み）で、強ブレイク・超ダウン・タクティクスの上乗せ（`getMaxDamageRate`）を含まない。攻撃で増やせる上限は `logic/damage.js` の `getDamageRateLimit` を使う（タクティクスの上乗せは、攻撃がバーストの対象のときだけ。超越ゲージはスタイルとスキルの両方の属性、部隊シンクロは部隊が一致）。すでに上限を超えている破壊率は、増やしも減らしもしない。

スタイルは `assets/styles/damage.css`。App.js が全ページをまとめて読み込むので、このファイルは全ページに効く。ダメージ計算機専用の指定には `:where(.dmg-calc-page)` を付ける（`DmgCalcPage` が表示中だけ body に付ける。詳細度 0 なので優先順位は変わらない）。付いていない指定はシミュレーターや共有部品でも使われているため、変えるとほかの画面も変わる。

dmgCalc 内の定数（`TROOP_KBN` など）は `dmgCalc/const.js`、表示用ヘルパー（グラデーション、カンマ除去）は `utils/display.js`、敵マスタの更新（`updateEnemyStatus`、`loadSavedFreeEnemies`）は `utils/enemy.js` にある。

バフ設定マップ（`buffSettingMap`: バフ種別キー → [1個目, 2個目] → バフキー → 設定）、`abilitySettingMap`、`passiveSettingMap`、`state.resistDown` は **state に持たず、`DamageCalculation` で描画時に派生値として計算する**。state に持つのは利用者が変えた分だけ（`buffOverrides`: skill_lv と collect、`abilityOverrides`/`passiveOverrides`: チェック）で、候補（`buffGroup`）や既定値が作り直されたら破棄する。設定を変えるときは argument の `setBuffSkillLv`/`setBuffCollect`/`setAbilityChecked`/`setPassiveChecked` を使う。効果量（`calcEffectSize`）は `buildBuffSettingMap`（`logic/buffSettings.js`）が `getEffectSize` で計算する。`getEffectSize` に渡す state は `effectState`（enemyInfo/correction/hard/hardEx/score が変わったときだけ変わる）なので、`getEffectSize` の経路で state のほかの項目を読むようにしたら `DamageCalculation` の `effectState` の deps も直すこと。また `getEffectSize` はほかのバフの `calcEffectSize` や `state.resistDown` を読まない前提で計算順を組んでいる（読むと循環する）。最適バフの自動選択は `buff/BuffArea.jsx` の 1 つの effect で行う。`getBestBuffKeys` は効果量 → `use_cost` の順に並べ、同点なら入力順を保つので、`buffGroup` の並び順を変えると同点時の選択が変わる。

子コンポーネントに渡す `argument` には `state`（敵まわりの reducer state）を**入れない**（HP/DP/破壊率の変更で、`React.memo` にした CharaStatus/AttackList/BuffArea を再描画しないため）。state が必要なところは props か `useDamageState()`（`dmgCalc/DamageStateContext.js`）から読み、logic の関数には `{ ...argument, state }` を渡す。ダメージ計算（`getDamageResult`）は `useDeferredValue` で遅延して行う。

**シミュレーター**（`components/spodSim/`）: `turnData` オブジェクトを扱うターンエンジン。最上位の `SettingArea.jsx` がターンリストの reducer を持ち、`BattleArea.jsx` がターンの一覧を表示する。定数は `spodSim/const.js`。画面の部品は領域ごとのサブフォルダに置く: `setting/`（キャラ・敵・詳細設定、制約事項）、`battle/`（ターン、ユニット、OD ゲージ、バフアイコン）、`modal/`（各モーダル）。同じフォルダ内は相対パス、フォルダをまたぐときは `components/spodSim/...` の絶対パスでインポートする。ターンの処理は `logic/` にある:
- `init.js`: 初期バトルデータを構築
- `action.js`: 行動処理（`startAction`、スキルの発動、追撃、行動順）
- `turn.js`: ターン進行（`startTurn`、ターン・ユニットごとの初期化、バフの経過）
- `replay.js`: ユーザー操作の記録・反映と、ターンの複製・作り直し（`recreateTurnData`、`recreateFollowingTurns`、`cloneTurn`）
- `overDrive.js`: OD ゲージ（獲得量の計算、行動後の試算 `refreshOverDrive`、OD の発動と解除）
- `cost.js`: スキルの消費（`getSpCost` など）
- `target.js`: 効果の対象（`getTargetList`）
- `check.js`: 判定・検索（バフ・アビリティの有無、発動条件 `judgmentCondition`、弱点・耐性、`getUnitData`）
- `buff.js`: バフ・デバフの付与と消費。単独発動（ターン制限のあるバフ）は同じものが重なって付いてよい。攻撃に効く単独発動（属性のバフは属性が一致するもの）があれば、付いた順番に関係なく、同じ種類の通常のバフは消費しない（効果量は比べない。連撃だけは `action.js` の `getUseFunnelBuffs` で合計を比べる。OD の計算は `getFunnelHitCount` で数えるだけにし、消費は `consumeFunnel` で 1 回の攻撃につき 1 度だけ行う）
- `ability.js`: タイミングに応じたアビリティの発動（`spodSim/const.js` の `ABILITY_TIMING`）。行動開始時（`ACTION_START`）は `action.js` の `actionProc` の先頭で、OD 中・追加ターンも含めて行動のたびに 1 回発動する。`startTurn` は行動のあとに次のターンを始める処理なので、行動開始時のものを `startTurn` で発動しないこと。行動が終わると消えるバフ（ラッシュ）は `ACTION_END_BUFF_LIST` に入れ、`actionProc` の最後で消す

`logic/` のファイルはお互いを import し合っている（循環参照）。どれも関数の中でだけ使っているので動くが、モジュールの最上位で他のファイルの関数や値を使う（定数を計算するなど）と、読み込み順によって undefined になるので避けること。

**神威化**（`ABILITY_ID.SHINI` を持つスタイル）: 発動は操作の `triggerShini` に記録し、状態はユニットの `isShini` に持つ（戦闘が終わるまで続く。トークン 10 以上で発動でき、消費しない）。前衛で使えるスキルは `check.js` の `isUsableInShini` で決まり（攻撃スキルだけ。通常攻撃は裂斬に変わり、裂斬は神威状態のときだけ使える）、画面の選択欄と `reflectUserOperation` の両方で使う。消費SP は `getSpCost` で 0、裂斬の 2 回行動は `actionProc`、消費しないバフは `buff.js` の `SHINI_KEEP_BUFF_LIST` と `consumeFunnel`（属性付きの攻撃力・CRT のバフは通常どおり消費する）。連撃（25%×3）は、鬼神化と同じく行動のたびに単独発動の連撃として付け（`styleUniqueAction`）、スキルの連撃とは重ならず効果の高いほうが使われる。

ユーザーの操作はターンごとの `userOperation` として記録され、それを再生することでターンリストを再構築する（`recreateTurnData`）。ターンは必ず「前のターン（最初のターンは戦闘の初期データ `baseTurn`）から次のターンを始め、操作を反映する（`reflectUserOperation`）」という同じ処理で作る。画面の操作（`battle/TurnData.jsx`）も、ターンを直接書き換えずに、今見えている状態（`getCurrentOperation`）に変更を加えた操作を作り、`rebuildTurn` でそのターンを作り直す（`SettingArea` の `changeOperation`）。こうすることで、操作した直後と保存して読み込んだあとの表示が同じになるので、ターンの中身を直接変える処理を足さないこと。`reflectUserOperation` は操作を書き換えず、実際に反映した結果（行動の選択 `kbAction`、OD・鬼神化の発動、配置、スキル）はターンの側に持つ。画面はターンの側の値を表示する。「調整」の値（`unitAdjust`）だけは操作に入れず、そのターンにだけ持つ（前のターンを変えたときや読込では元に戻る仕様）。保存と読み込みの画面は `modal/ModalSaveLoad.jsx`、保存データの作成・読み込み（スロット、ファイル、共有URL で共通）は `spodSim/saveData.js` にある。共有URL は `/#/simulator?d=<保存データ>` の形で、`SettingArea` が開いたときに読み込むか確認し、URL からパラメータを消す。`pako` による圧縮ヘルパーは `utils/common.js` にある。

**更新履歴**: 利用者の操作や使い方が変わる変更（機能の追加、操作の変更、保存データの扱いの変更など。見た目だけの変更や内部の整理は載せず、関連する変更は 1 件にまとめる。文は 1 行程度で、例や細かい条件は書かない）は、`src/data/changeLog.js`（DB から出力するマスタと違い、手で書く）の末尾に 1 行追加する（id は連番で、付け直さない。`pages` に対象の画面）。`date` には作業日を仮に入れておく。`sync-src.ps1` の実行時に、本番用の最新コミットにまだない id の日付が、すべてその日に書き換わる（書き換わったら開発用でもコミットする）。トップ（`components/Index.jsx`）に全画面分、各画面にはヘッダー（`components/HeaderNav.jsx`）から開く一覧にその画面の分が出る。まだ見ていない 30 日以内の履歴には NEW の印が付き、既読の位置は `localStorage` の `changelog_seen_<画面>` に記録する。表示は `components/ChangeLog.jsx`。

**広告（`components/AdLayout.jsx`）**: 広告の枠以外の要素（本文など）に、`ad-` で始まる名前や `banner` など、広告と思われるクラス名・id を付けない。広告ブロッカーのフィルタ（EasyList など）に隠され、本文ごと表示されなくなる（`ad-content` で実際に起きた）。フィルタは `localhost` と `github.io` を例外にしているので、開発環境では再現しない。

**アセット**: 画像は `src/assets/<カテゴリ>/` 以下の `.webp` ファイル。各フォルダの `index.js` が `require.context` でフォルダ内の `.webp` をすべて自動で読み込み、拡張子を除いたファイル名をキーにする。画像を追加するにはファイルを置くだけでよい。データの各行はこのキーで画像を参照する（例: `styleList` の `image_url`）。
