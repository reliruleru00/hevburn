// ローカルの PostgreSQL から src/data のマスタファイルを出力する。
// （postgres.xlsm / enemy.xlsm / calendar.xlsm の出力マクロと同じ形式。enemyList は DP・HP を gauges にまとめるため、このスクリプトでだけ出力する）
//
//   node scripts/export-data.js                    すべて出力
//   node scripts/export-data.js skillList enemyList  指定したものだけ出力
//   node scripts/export-data.js --check [名前...]   書き込まず、今のファイルとの差だけ表示
//
// 出力の前に DB の整合性（同じ ID の行の食い違い、参照切れなど）を調べ、問題があれば何も書き込まずに終わる。
//
// 接続には psql を使う。パスワードは pgpass.conf から読まれるので、ここには書かない。
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "src", "data");
const PSQL_ARGS = ["-X", "-w", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-d", "postgres", "-U", "postgres", "-f", "-"];

// 1 行を 1 つの JSON にする。null の項目は省く
const rows = (inner) => `select json_strip_nulls(to_json(t)) || ',' from (${inner}) t`;
// null の項目も残す
const rowsWithNull = (inner) => `select to_json(t) || ',' from (${inner}) t`;

const QUERIES = {
    charaData: rows(`select * from character_name order by chara_id`),

    styleList: rows(`select * from character_style order by style_id`),

    skillList: rows(`
        select distinct skill_id, skill_name, chara_id, style_id, cost_type, use_cost, reduced_cost
             , skill_element, skill_active, skill_kind, skill_attribute, conditions, conditions_value
          from skill_list
         order by skill_id`),

    skillAttack: rows(`
        select a.attack_id, a.skill_id
             , b.skill_name || case when a.name_add = '' then '' else '(' || a.name_add || ')' end as attack_name
             , b.chara_id, b.style_id, c.ref_status_1, c.ref_status_2, c.ref_status_3
             , a.attack_element, a.min_power, a.max_power, a.hit_count, a.destruction, a.param_limit
             , a.hp_damege, a.dp_damege, b.max_lv, a.range_area, a.damege_distribution
             , a.token_power_up, a.penetration
             , a.rest_dp, a.rest_sp, a.conditions, a.conditions_value
          from skill_attack a
         inner join skill_list b on a.skill_id = b.skill_id
         inner join attack_ref c on a.ref_kind = c.ref_kind
         order by a.attack_id`),

    skillEffect: rows(`
        select a.effect_id, b.skill_id, a.effect_type, a.effect_no, a.effect_size, a.effect_unit
             , a.effect_limit, a.effect_count, a.effect_turn, a.element, b.chara_id, b.style_id
             , b.skill_name || case when a.name_add = '' then '' else '(' || a.name_add || ')' end as buff_name
             , a.min_power, a.max_power, a.param_limit, a.max_lv
             , a.attack_timing
             , a.range_area, a.target_element, a.conditions, a.conditions_value, a.first_only
          from skill_effect a
         inner join skill_list b on a.skill_id = b.skill_id
         order by a.effect_id`),

    passiveList: rows(`
        select distinct skill_id, passive_name, passive_explan, passive_short_explan
             , element, target_element, activation_place
          from skill_passive
         order by skill_id`),

    passiveEffect: rows(`
        select skill_id, range_area, activation_timing, effect_type, effect_no, effect_size
             , effect_unit, effect_limit, effect_count, element, conditions, conditions_value
          from skill_passive
         order by skill_id, item_no`),

    abilityList: rows(`
        select distinct ability_id, ability_name, ability_explan, ability_short_explan
             , activation_place, physical, element, target_element
          from ability
         order by ability_id`),

    abilityEffect: rows(`
        select ability_id, range_area, activation_timing, effect_type, effect_no, effect_size
             , effect_unit, effect_limit, effect_count, element, conditions, conditions_value, first_only
          from ability
         order by ability_id, item_no`),

    resonanceList: rows(`
        select distinct resonance_id, resonance_name, resonance_text
          from resonance
         order by resonance_id`),

    resonanceEffect: rows(`
        select resonance_id, item_no, effect_type, effect_no
             , effect_limit_0, effect_limit_1, effect_limit_2, effect_limit_3, effect_limit_4
             , activation_timing, activation_place, conditions, conditions_value
          from resonance
         order by resonance_id, item_no`),

    buffKind: rows(`
        select distinct buff_kbn, replace_name, buff_name, buff_icon, duplication
          from buff_kind
         order by buff_kbn`),

    buffEffect: rows(`
        select buff_kbn, effect_type, effect_no, effect_size, activation_place
             , ref_status_1, ref_status_2, conditions, conditions_value
          from buff_kind
         order by buff_kbn, effect_type`),

    conditionKind: rows(`select conditions, condition_name from condition_kind order by conditions`),

    // DP・HP は enemy_gauge から、削る順の配列 gauges（kind 1: DP、2: HP）にして出力する
    enemyList: rows(`
        select e.enemy_class, e.enemy_class_no, e.enemy_name, e.enemy_stat
             , e.e_shield, e.e_shield_element_1, e.e_shield_element_2, e.e_shield_element_3
             , e.e_shield_element_4, e.e_shield_element_5
             , (select json_agg(json_build_object('kind', g.gauge_kind, 'value', g.max_value) order by g.gauge_no)
                  from enemy_gauge g
                 where g.enemy_class = e.enemy_class and g.enemy_class_no = e.enemy_class_no) as gauges
             , e.destruction, e.destruction_limit
             , e.element_1, e.element_2, e.element_3, e.element_4, e.element_5
             , e.physical_1, e.physical_2, e.physical_3, e.element_0, e.enemy_count, e.sub_no
             , e.group_no, g.group_name
             , (select json_agg(json_strip_nulls(json_build_object('no', l.level_no, 'name', l.level_name
                       , 'enemy_stat', l.enemy_stat
                       , 'gauges', (select json_agg(json_build_object('kind', lg.gauge_kind, 'value', lg.max_value) order by lg.gauge_no)
                                      from enemy_level_gauge lg
                                     where lg.enemy_class = l.enemy_class and lg.enemy_class_no = l.enemy_class_no
                                       and lg.level_no = l.level_no)
                       , 'destruction', l.destruction, 'destruction_limit', l.destruction_limit
                       , 'level_bonus', l.level_bonus, 'damage_limit', l.damage_limit, 'damage_rate', l.damage_rate
                       , 'no_break_bonus', l.no_break_bonus
                       , 'default', case when l.is_default = 1 then true end, 'ex', case when l.is_ex = 1 then true end))
                       order by l.level_no)
                  from enemy_level l
                 where l.enemy_class = e.enemy_class and l.enemy_class_no = e.enemy_class_no) as levels
          from enemy e
          left join enemy_group g on g.enemy_class = e.enemy_class and g.group_no = e.group_no
         order by e.enemy_class, e.enemy_class_no`),

    scoreGrade: rows(`select * from grade order by score_attack_no, half, grade_no`),

    scoreBonus: rowsWithNull(`select * from bonus order by score_attack_no, half, bonus_no`),

    artsList: rowsWithNull(`select * from arts_list order by troops, rarity, chara_id`),

    calendarData: `
        select json_agg(category_json order by category_order)::text
          from (
            select c.display_order as category_order
                 , json_strip_nulls(json_build_object(
                       'categoryId', to_json(c.category_id)
                     , 'categoryCode', c.category_code
                     , 'categoryName', c.category_name
                     , 'color', c.color
                     , 'events', coalesce((
                           select json_agg(event_json order by event_order, start_date, event_id)
                             from (
                               select e.display_order as event_order, e.start_date, e.event_id
                                    , json_strip_nulls(json_build_object(
                                          'eventId', to_json(e.event_id)
                                        , 'eventName', e.event_name
                                        , 'startDate', to_json(e.start_date)
                                        , 'endDate', to_json(e.end_date)
                                        , 'description', e.description
                                        , 'url', e.url
                                        , 'imageUrl', e.image_url
                                        , 'icon', e.icon
                                        , 'tags', coalesce((
                                              select json_agg(t.tag_name order by t.tag_name)
                                                from calendar_event_tag et
                                                join calendar_tag t on t.tag_id = et.tag_id
                                               where et.event_id = e.event_id), '[]'::json)
                                      )) as event_json
                                 from calendar_event e
                                where e.category_id = c.category_id
                             ) event_rows), '[]'::json)
                   )) as category_json
              from calendar_category c
          ) category_rows`,
};

// 1 テーブルにまとめているマスタで、同じ ID の行なのに共通の項目が違うものを探す
const headerMismatch = (table, id, columns) => `
    select '${id} ' || ${id} || ': ' || string_agg(distinct col, ', ')
      from (
        select t.${id}, e.key as col
          from ${table} t, json_each_text(to_json(t)) e
         where e.key in (${columns.map((column) => `'${column}'`).join(", ")})
         group by t.${id}, e.key
        having count(distinct coalesce(e.value, '(null)')) > 1
      ) m
     group by ${id}
     order by ${id}`;

// skill_kind のうち、習得元のスタイルがないもの（マスター・オーブ・共通行動）と、キャラもないもの
const KIND_WITHOUT_STYLE = [5, 7, 9];
const KIND_WITHOUT_CHARA = [7, 9];
// skill_attribute の「没入」
const ATTRIBUTE_IMMERSION = 6;
// 攻撃スキルの効果のうち、発動の順番（attack_timing）を入れるバフ（effect_type 8 の effect_no）。
// 攻撃アップ、属性攻撃アップ、心眼、破壊率アップ、クリティカル（率・ダメージ、属性も）、チャージ、連撃
const ATTACK_TIMING_BUFF = [0, 1, 2, 5, 6, 7, 8, 9, 10, 12, 16];

// 参照先（parent の同名の列）がない行を探す
const missingParent = (table, id, column, parent) => `
    select '${id} ' || t.${id} || ': ${column} ' || coalesce(t.${column}::text, '(null)')
      from ${table} t
     where not exists (select 1 from ${parent} p where p.${column} = t.${column})
     order by t.${id}`;

// 条件（conditions・conditions_value）を持つテーブルと、行を特定する列、出力先
const CONDITION_TABLES = [
    ["ability", "ability_id", ["abilityEffect"]],
    ["skill_passive", "skill_id", ["passiveEffect"]],
    ["skill_list", "skill_id", ["skillList"]],
    ["skill_attack", "attack_id", ["skillAttack"]],
    ["skill_effect", "effect_id", ["skillEffect"]],
    ["resonance", "resonance_id", ["resonanceEffect"]],
    ["buff_kind", "buff_kbn", ["buffEffect"]],
];

// src/utils/const.js の CONDITIONS を「番号 名前」の一覧で返す
function readConstConditions() {
    const text = fs.readFileSync(path.join(DATA_DIR, "..", "utils", "const.js"), "utf8");
    const body = text.match(/export const CONDITIONS = \{([\s\S]*?)\n?\r?\n\}/);
    if (!body) throw new Error("const.js の CONDITIONS を読めません");
    return [...body[1].matchAll(/^\s*(\w+):\s*(\d+)/gm)].map(([, name, no]) => `${no} ${name}`);
}

// skill_list で同じ source_id を共有してよいもの（属性の切り替えなどで行を分けたスキル）
const SHARED_SKILL_SOURCE = [
    46001113, // 黒曜のオーバーロード(火)・(闇)
    46001215, // コードダクネス(火)・(闇)
    46001315, // 最高潮！アオハルオンステージ(氷)・(雷)
    46001513, // レッドスピネル、アイオライト
    46001516, // ブラッディ・バーン、フィンブル・ダンス
    46002211, // コズミックレイ(氷)・(闇)
    46002215, // ラグナロク・ノヴァ(氷)・(闇)
    46004113, // 蒼焔ノ迷宮、蒼焔ノ螺旋
    46004222, // 獅子の双爪・焔、獅子の双爪・爍
    46004225, // 月影双閃・焔、月影双閃・爍
    46009206, // 没入(雷)・(光)・(闇)
];
// 共通行動の skill_kind（元データにないので source_id は空欄）
const KIND_COMMON_ACTION = 9;
// source_id が空欄でよいスタイル（ユニソンのカレンちゃん側。元データでは 176 に含まれる）
const STYLE_WITHOUT_SOURCE = [177];

// src/utils/const.js の ID の定数を、DB の名前と照合する。
// 各行は「名前: ID, // DB の名前」の形で書く
const constNameMismatch = (constName, table, id, column) => (title) => {
    const text = fs.readFileSync(path.join(DATA_DIR, "..", "utils", "const.js"), "utf8");
    const body = text.match(new RegExp(`export const ${constName} = \\{([\\s\\S]*?)\\n\\}`));
    if (!body) throw new Error(`const.js の ${constName} を読めません`);
    const names = new Map(execSql(title, `select json_build_array(${id}, ${column}) from ${table}`)
        .map((line) => JSON.parse(line)));
    return body[1].split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("//"))
        .filter((line) => {
            const entry = line.match(/^\w+:\s*(\d+),\s*\/\/\s*(.+)$/);
            return !entry || names.get(Number(entry[1])) !== entry[2];
        })
        .map((line) => `${line}（DB: ${names.get(Number(line.match(/\d+/)?.[0])) ?? "なし"}）`);
};

// スコアアタックの敵の enemy_class
const ENEMY_CLASS_SCORE_ATTACK = 6;

// 出力前の整合性チェック。sql は問題のある行だけを文字列で返す
// （sql の代わりに find で調べることもできる）。
// targets のどれかを出力するときに実行する
const CHECKS = [
    {
        title: "enemy_gauge: ゲージがない、gauge_no が 1 からの連番でない、最後が HP でない、"
            + "gauge_kind が 1（DP）・2（HP）でない、max_value が 0 以下、Eシールドの敵に DP がある",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || e.enemy_class || ' enemy_class_no ' || e.enemy_class_no || ': ' || e.enemy_name
                || ' ゲージ ' || coalesce(string_agg(g.gauge_no || ':' || g.gauge_kind || ':' || g.max_value, ', ' order by g.gauge_no), '(なし)')
                || case when e.e_shield is null then '' else ' Eシールド ' || e.e_shield end
              from enemy e
              left join enemy_gauge g on g.enemy_class = e.enemy_class and g.enemy_class_no = e.enemy_class_no
             group by e.enemy_class, e.enemy_class_no, e.enemy_name, e.e_shield
            having count(g.gauge_no) = 0
                or max(g.gauge_no) <> count(g.gauge_no) or min(g.gauge_no) <> 1
                or (array_agg(g.gauge_kind order by g.gauge_no desc))[1] <> 2
                or bool_or(g.gauge_kind not in (1, 2)) or bool_or(g.max_value <= 0)
                or (e.e_shield is not null and bool_or(g.gauge_kind = 1))
             order by e.enemy_class, e.enemy_class_no`,
    },
    {
        title: "enemy: Eシールドの敵に減らせる属性（e_shield_element_1〜5 の 1）がない、または Eシールドのない敵に属性がある",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || enemy_class || ' enemy_class_no ' || enemy_class_no || ': ' || enemy_name
                || ' e_shield ' || coalesce(e_shield::text, '(空欄)')
              from enemy
             where (e_shield is not null) <> (1 in (coalesce(e_shield_element_1, 0), coalesce(e_shield_element_2, 0),
                       coalesce(e_shield_element_3, 0), coalesce(e_shield_element_4, 0), coalesce(e_shield_element_5, 0)))
             order by enemy_class, enemy_class_no`,
    },
    {
        title: "enemy: 区分（group_name）が group_no・enemy_group に変換されていない（node scripts/enemy-group.js を実行する）",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || e.enemy_class || ' enemy_class_no ' || e.enemy_class_no || ': ' || e.enemy_name
                || ' group_name ' || coalesce(e.group_name, '(空欄)') || ' group_no ' || coalesce(e.group_no::text, '(空欄)')
              from enemy e
              left join enemy_group g on g.enemy_class = e.enemy_class and g.group_no = e.group_no
             where nullif(btrim(e.group_name), '') is distinct from g.group_name
                or (e.group_no is not null and g.group_no is null)
            union all
            select 'enemy_group ' || g.enemy_class || ' ' || g.group_no || ': ' || g.group_name || ' を使う敵がない'
              from enemy_group g
             where not exists (select 1 from enemy e where e.enemy_class = g.enemy_class and e.group_no = g.group_no)`,
    },
    {
        title: "enemy: 同じ enemy_class の中に、区分（group_name）のある敵とない敵がある",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || enemy_class || ': 区分なし '
                || string_agg(enemy_class_no::text, ', ' order by enemy_class_no) filter (where nullif(btrim(group_name), '') is null)
              from enemy
             group by enemy_class
            having count(nullif(btrim(group_name), '')) between 1 and count(*) - 1
             order by enemy_class`,
    },
    {
        title: "enemy_level: enemy にない敵、level_no が 1 からの連番でない、初期値（is_default = 1）が 1 つでない、"
            + "初期値の防御値・破壊係数・破壊率上限が enemy と違う、is_default・is_ex が 1・空欄でない",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || l.enemy_class || ' enemy_class_no ' || l.enemy_class_no || ': ' || coalesce(e.enemy_name, '(enemy にない)')
                || ' 難易度 ' || count(*) || ' 件、初期値 ' || count(*) filter (where l.is_default = 1) || ' 件'
              from enemy_level l
              left join enemy e on e.enemy_class = l.enemy_class and e.enemy_class_no = l.enemy_class_no
             group by l.enemy_class, l.enemy_class_no, e.enemy_name, e.enemy_stat, e.destruction, e.destruction_limit
            having e.enemy_name is null
                or min(l.level_no) <> 1 or max(l.level_no) <> count(*)
                or count(*) filter (where l.is_default = 1) <> 1
                or bool_or(l.is_default is not null and l.is_default <> 1)
                or bool_or(l.is_ex is not null and l.is_ex <> 1)
                or bool_or(l.is_default = 1 and (l.enemy_stat <> e.enemy_stat
                    or coalesce(l.destruction, e.destruction) <> e.destruction
                    or coalesce(l.destruction_limit, e.destruction_limit) <> e.destruction_limit))
             order by l.enemy_class, l.enemy_class_no`,
    },
    {
        // 画面は難易度を変えてもゲージの数を変えない（state.gaugeRate の並びがそのまま）ので、種類の並びをそろえる
        title: "enemy_level_gauge: enemy_level にない難易度、ゲージのない難易度、gauge_no が 1 からの連番でない、"
            + "ゲージの種類の並びが enemy_gauge と違う、max_value が 0 以下、初期値の難易度の値が enemy_gauge と違う",
        targets: ["enemyList"],
        sql: `
            with lg as (
                select l.enemy_class, l.enemy_class_no, l.level_no, l.level_name, l.is_default
                     , string_agg(g.gauge_kind::text, ',' order by g.gauge_no) as kinds
                     , string_agg(g.max_value::text, ',' order by g.gauge_no) as gauge_values
                     , count(g.gauge_no) as n, min(g.gauge_no) as min_no, max(g.gauge_no) as max_no
                     , coalesce(bool_or(g.max_value <= 0), false) as bad_value
                  from enemy_level l
                  left join enemy_level_gauge g
                    on g.enemy_class = l.enemy_class and g.enemy_class_no = l.enemy_class_no and g.level_no = l.level_no
                 group by l.enemy_class, l.enemy_class_no, l.level_no, l.level_name, l.is_default
            ), eg as (
                select enemy_class, enemy_class_no
                     , string_agg(gauge_kind::text, ',' order by gauge_no) as kinds
                     , string_agg(max_value::text, ',' order by gauge_no) as gauge_values
                  from enemy_gauge group by enemy_class, enemy_class_no
            )
            select 'enemy_class ' || lg.enemy_class || ' enemy_class_no ' || lg.enemy_class_no || ' 難易度 ' || lg.level_name
                || ' ゲージ ' || coalesce(lg.kinds, '(なし)') || ' / ' || coalesce(lg.gauge_values, '') || '（enemy_gauge: '
                || coalesce(eg.kinds, '(なし)') || ' / ' || coalesce(eg.gauge_values, '') || '）'
              from lg
              left join eg on eg.enemy_class = lg.enemy_class and eg.enemy_class_no = lg.enemy_class_no
             where lg.n = 0 or lg.min_no <> 1 or lg.max_no <> lg.n or lg.bad_value
                or lg.kinds is distinct from eg.kinds
                or (lg.is_default = 1 and lg.gauge_values is distinct from eg.gauge_values)
            union all
            select 'enemy_level_gauge ' || g.enemy_class || ' ' || g.enemy_class_no || ' level_no ' || g.level_no || ': enemy_level にない'
              from enemy_level_gauge g
             where not exists (select 1 from enemy_level l where l.enemy_class = g.enemy_class
                                  and l.enemy_class_no = g.enemy_class_no and l.level_no = g.level_no)`,
    },
    {
        // 予測スコアの値は、スコアアタックの敵の難易度にだけ、すべて入れる
        title: "enemy_level: スコアアタックの敵の難易度に予測スコアの値（level_bonus・damage_limit・damage_rate）がない、"
            + "スコアアタックの敵に難易度がない、ほかのコンテンツの難易度に予測スコアの値がある",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || l.enemy_class || ' enemy_class_no ' || l.enemy_class_no || ' 難易度 ' || l.level_name
              from enemy_level l
             where (l.enemy_class = ${ENEMY_CLASS_SCORE_ATTACK})
                   <> (l.level_bonus is not null and l.damage_limit is not null and l.damage_rate is not null)
                or (l.enemy_class <> ${ENEMY_CLASS_SCORE_ATTACK} and l.no_break_bonus is not null)
            union all
            select 'enemy_class ' || e.enemy_class || ' enemy_class_no ' || e.enemy_class_no || ': ' || e.enemy_name || ' に難易度がない'
              from enemy e
             where e.enemy_class = ${ENEMY_CLASS_SCORE_ATTACK}
               and not exists (select 1 from enemy_level l where l.enemy_class = e.enemy_class and l.enemy_class_no = e.enemy_class_no)`,
    },
    {
        title: "enemy_gauge: enemy にない敵のゲージ",
        targets: ["enemyList"],
        sql: `
            select 'enemy_class ' || g.enemy_class || ' enemy_class_no ' || g.enemy_class_no || ' gauge_no ' || g.gauge_no
              from enemy_gauge g
             where not exists (select 1 from enemy e where e.enemy_class = g.enemy_class and e.enemy_class_no = g.enemy_class_no)
             order by g.enemy_class, g.enemy_class_no, g.gauge_no`,
    },
    {
        title: "ability: 同じ ability_id の行で共通の項目が違う",
        targets: ["abilityList", "abilityEffect"],
        sql: headerMismatch("ability", "ability_id", ["ability_name", "ability_explan", "ability_short_explan",
            "activation_place", "physical", "element", "target_element"]),
    },
    {
        title: "skill_passive: 同じ skill_id の行で共通の項目が違う",
        targets: ["passiveList", "passiveEffect"],
        sql: headerMismatch("skill_passive", "skill_id", ["passive_name", "passive_explan", "passive_short_explan",
            "activation_place", "element", "target_element"]),
    },
    {
        title: "resonance: 同じ resonance_id の行で共通の項目が違う",
        targets: ["resonanceList", "resonanceEffect"],
        sql: headerMismatch("resonance", "resonance_id", ["resonance_name", "resonance_text"]),
    },
    {
        title: "buff_kind: 同じ buff_kbn の行で共通の項目が違う",
        targets: ["buffKind", "buffEffect"],
        sql: headerMismatch("buff_kind", "buff_kbn", ["replace_name", "buff_name", "buff_icon", "duplication"]),
    },
    {
        title: "character_style: 参照先のアビリティ・共鳴がない",
        targets: ["styleList", "abilityList", "abilityEffect", "resonanceList", "resonanceEffect"],
        sql: `
            select 'style_id ' || s.style_id || ': ' || e.key || ' ' || e.value
              from character_style s, json_each_text(to_json(s)) e
             where e.key like 'ability%' and e.value is not null
               and case when e.key = 'ability_resonance'
                        then not exists (select 1 from resonance r where r.resonance_id = e.value::numeric)
                        else not exists (select 1 from ability a where a.ability_id = e.value::numeric) end
             order by s.style_id, e.key`,
    },
    {
        title: "character_style: 参照先のキャラがない",
        targets: ["charaData", "styleList"],
        sql: missingParent("character_style", "style_id", "chara_id", "character_name"),
    },
    {
        title: "arts_list: 参照先のキャラがない",
        targets: ["charaData", "artsList"],
        sql: missingParent("arts_list", "image_url", "chara_id", "character_name"),
    },
    {
        title: "skill_list: 参照先のキャラがない",
        targets: ["charaData", "skillList"],
        // オーブ・共通行動だけは chara_id を 0 にする
        sql: `
            select 'skill_id ' || k.skill_id || ': chara_id ' || k.chara_id
              from skill_list k
             where case when k.skill_kind in (${KIND_WITHOUT_CHARA.join(", ")}) then k.chara_id <> 0
                        else not exists (select 1 from character_name c where c.chara_id = k.chara_id) end
             order by k.skill_id`,
    },
    {
        title: "skill_list: skill_element は没入だけに入れる（没入以外は 0）",
        targets: ["skillList"],
        sql: `
            select 'skill_id ' || skill_id || ': skill_element ' || skill_element
              from skill_list
             where (skill_element <> 0) <> (coalesce(skill_attribute, 0) = ${ATTRIBUTE_IMMERSION})
             order by skill_id`,
    },
    {
        title: "skill_list: reduced_cost は条件（conditions）とセットで入れ、use_cost より小さくする",
        targets: ["skillList"],
        sql: `
            select 'skill_id ' || skill_id || ': use_cost ' || use_cost || ', reduced_cost '
                || coalesce(reduced_cost::text, '(空欄)') || ', conditions ' || coalesce(conditions::text, '(空欄)')
              from skill_list
             where (reduced_cost is not null) <> (coalesce(conditions, 0) <> 0)
                or reduced_cost >= use_cost
             order by skill_id`,
    },
    {
        title: "skill_list: 習得元のスタイルがない、またはキャラが違う",
        targets: ["skillList", "styleList"],
        // マスター・オーブ・共通行動だけは style_id を 0 にする
        sql: `
            select 'skill_id ' || k.skill_id || ': style_id ' || k.style_id
              from skill_list k
             where case when k.skill_kind in (${KIND_WITHOUT_STYLE.join(", ")}) then k.style_id <> 0
                        else not exists (select 1 from character_style s
                                          where s.style_id = k.style_id and s.chara_id = k.chara_id) end
             order by k.skill_id`,
    },
    {
        title: "character_style: source_id が空欄",
        targets: ["styleList"],
        sql: `
            select 'style_id ' || style_id || ': ' || style_name
              from character_style
             where source_id is null and style_id not in (${STYLE_WITHOUT_SOURCE.join(", ")})
             order by style_id`,
    },
    {
        title: "skill_list: source_id が空欄（共通行動だけは空欄にする）",
        targets: ["skillList"],
        sql: `
            select 'skill_id ' || skill_id || ': ' || skill_name || ' source_id ' || coalesce(source_id::text, '(空欄)')
              from skill_list
             where (source_id is null) <> (skill_kind = ${KIND_COMMON_ACTION})
             order by skill_id`,
    },
    {
        title: "skill_list: source_id が重複している（行を分けたスキルなら SHARED_SKILL_SOURCE に足す）",
        targets: ["skillList"],
        sql: `
            select 'source_id ' || source_id || ': ' || string_agg(skill_id || ' ' || skill_name, ', ' order by skill_id)
              from skill_list
             where source_id not in (${SHARED_SKILL_SOURCE.join(", ")})
             group by source_id
            having count(*) > 1
             order by source_id`,
    },
    {
        title: "const.js の SKILL_ID のコメントが、DB のスキル名と合わない",
        targets: ["skillList"],
        find: constNameMismatch("SKILL_ID", "skill_list", "skill_id", "skill_name"),
    },
    {
        title: "const.js の TACTICS_STYLE_ID のコメントが、DB のスタイル名と合わない",
        targets: ["styleList"],
        find: constNameMismatch("TACTICS_STYLE_ID", "character_style", "style_id", "style_name"),
    },
    {
        title: "skill_attack: 参照先のスキルがない",
        targets: ["skillAttack", "skillList"],
        sql: missingParent("skill_attack", "attack_id", "skill_id", "skill_list"),
    },
    {
        title: "skill_attack: 参照先の ref_kind がない",
        targets: ["skillAttack"],
        sql: missingParent("skill_attack", "attack_id", "ref_kind", "attack_ref"),
    },
    {
        title: "skill_effect: 参照先のスキルがない",
        targets: ["skillEffect", "skillList"],
        sql: missingParent("skill_effect", "effect_id", "skill_id", "skill_list"),
    },
    {
        title: "skill_passive: 参照先のスキルがない",
        targets: ["passiveList", "passiveEffect", "skillList"],
        sql: missingParent("skill_passive", "skill_id", "skill_id", "skill_list"),
    },
    {
        title: "skill_effect: attack_timing は、攻撃スキルの攻撃を強くするバフだけに 1（攻撃前）か 2（攻撃後）を入れる",
        targets: ["skillAttack", "skillEffect"],
        sql: `
            select 'effect_id ' || e.effect_id || ': attack_timing ' || coalesce(e.attack_timing::text, '(空欄)')
              from skill_effect e
             where case when e.effect_type = 8 and e.effect_no in (${ATTACK_TIMING_BUFF.join(", ")})
                             and exists (select 1 from skill_attack a where a.skill_id = e.skill_id)
                        then coalesce(e.attack_timing, 0) not in (1, 2)
                        else e.attack_timing is not null end
             order by e.effect_id`,
    },
    {
        title: "skill_attack: 同じスキルで条件（conditions）が同じ行がある、または条件のない行が複数ある",
        targets: ["skillAttack"],
        sql: `
            select 'skill_id ' || skill_id || ': attack_id ' || string_agg(attack_id::text, ', ' order by attack_id)
              from skill_attack
             group by skill_id, conditions, conditions_value
            having count(*) > 1
             order by skill_id`,
    },
    ...CONDITION_TABLES.map(([table, id, targets]) => ({
        title: `${table}: conditions が condition_kind にない、または conditions_value が入っていない`,
        targets: [...targets, "conditionKind"],
        // conditions 0 は条件なし
        sql: `
            select '${id} ' || t.${id} || ': conditions ' || t.conditions
                || case when k.conditions is null then '（condition_kind にない）'
                        else '（' || k.condition_name || '）の conditions_value がない' end
              from ${table} t
              left join condition_kind k on k.conditions = t.conditions
             where t.conditions <> 0
               and (k.conditions is null or (k.value_required = 1 and t.conditions_value is null))
             order by t.${id}`,
    })),
    ...CONDITION_TABLES.map(([table, id, targets]) => ({
        title: `${table}: 条件 HAS_ABILITY の conditions_value のアビリティがない`,
        targets: [...targets, "abilityList", "abilityEffect"],
        sql: `
            select '${id} ' || t.${id} || ': conditions_value ' || t.conditions_value
              from ${table} t
             inner join condition_kind k on k.conditions = t.conditions and k.const_name = 'HAS_ABILITY'
             where not exists (select 1 from ability a where a.ability_id = t.conditions_value)
             order by t.${id}`,
    })),
    {
        title: "condition_kind: src/utils/const.js の CONDITIONS と番号か名前が合わない",
        targets: ["conditionKind"],
        find: (title) => {
            const db = execSql(title, "select conditions || ' ' || const_name from condition_kind order by conditions");
            const js = readConstConditions();
            return [
                ...db.filter((line) => !js.includes(line)).map((line) => `${line}（const.js にない）`),
                ...js.filter((line) => !db.includes(line)).map((line) => `${line}（condition_kind にない）`),
            ];
        },
    },
    {
        title: "skill_attack・skill_effect: name_add が NULL（出力でスキル名が消えるので空文字にする）",
        targets: ["skillAttack", "skillEffect"],
        sql: `
            select 'attack_id ' || attack_id from skill_attack where name_add is null
            union all
            select 'effect_id ' || effect_id from skill_effect where name_add is null`,
    },
];

function execSql(name, sql) {
    const result = spawnSync("psql", PSQL_ARGS, {
        input: sql + ";\n",
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, PGCLIENTENCODING: "UTF8" },
    });
    if (result.error) throw new Error(`psql を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`${name}: ${result.stderr.trim()}`);
    return result.stdout.replace(/\r\n/g, "\n").split("\n").filter((line) => line !== "");
}

// 問題があれば、見つかったものをまとめて 1 つのエラーにする
function runChecks(targets) {
    const problems = CHECKS
        .filter((check) => check.targets.some((target) => targets.includes(target)))
        .map(({ title, sql, find }) => ({ title, lines: find ? find(title) : execSql(title, sql) }))
        .filter(({ lines }) => lines.length > 0);
    if (problems.length === 0) return;
    const text = problems.map(({ title, lines }) => [`■ ${title}`, ...lines.map((line) => `    ${line}`)].join("\n"));
    throw new Error(`DB のデータに問題があるため、出力を中止しました。\n${text.join("\n")}`);
}

function runQuery(name, sql) {
    const lines = execSql(name, sql);
    // 空のテーブルでファイルを上書きしない
    if (lines.length === 0) throw new Error(`${name}: 出力する行がありません`);
    return lines;
}

function buildText(name, lines) {
    const body = lines.map((line) => `    ${line}`);
    const all = name === "calendarData"
        ? [`export const ${name} = `, ...body, ";"]
        : [`const ${name} = [`, ...body, "];"];
    return [...all, "", `export default ${name};`, ""].join("\r\n");
}

// 増えた行と減った行（変更された行は両方に数える）。並び順だけの違いも区別する
function diffLines(oldText, newText) {
    const count = new Map();
    const oldLines = oldText.replace(/\r\n/g, "\n").split("\n");
    const newLines = newText.replace(/\r\n/g, "\n").split("\n");
    oldLines.forEach((line) => count.set(line, (count.get(line) || 0) + 1));
    const added = newLines.filter((line) => {
        const n = count.get(line) || 0;
        if (n > 0) count.set(line, n - 1);
        return n === 0;
    });
    const removed = [...count.values()].reduce((sum, n) => sum + n, 0);
    const same = oldLines.join("\n") === newLines.join("\n");
    return { same, added: added.length, removed };
}

function main() {
    const args = process.argv.slice(2);
    const check = args.includes("--check");
    const names = args.filter((arg) => arg !== "--check");
    const unknown = names.filter((name) => !Object.hasOwn(QUERIES, name));
    if (unknown.length > 0) {
        throw new Error(`不明な名前: ${unknown.join(", ")}\n指定できる名前: ${Object.keys(QUERIES).join(", ")}`);
    }

    // 途中で失敗したときに一部だけ書き換わらないよう、全部取得してから書き込む
    const targets = names.length > 0 ? names : Object.keys(QUERIES);
    runChecks(targets);
    const outputs = targets.map((name) => {
        const lines = runQuery(name, QUERIES[name]);
        return { name, lines, text: buildText(name, lines) };
    });

    outputs.forEach(({ name, lines, text }) => {
        const file = path.join(DATA_DIR, `${name}.js`);
        const oldText = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
        const { same, added, removed } = diffLines(oldText, text);
        let status = "変更なし";
        if (!same) {
            status = added + removed === 0 ? "並び順のみ変更" : `変更あり（+${added} / -${removed} 行）`;
            if (!check) fs.writeFileSync(file, text, "utf8");
        }
        console.log(`${name}.js: ${lines.length} 件 ${status}`);
    });
    if (check) console.log("（--check のため書き込みなし）");
}

try {
    main();
} catch (e) {
    console.error(e.message);
    process.exitCode = 1;
}
