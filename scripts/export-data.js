// ローカルの PostgreSQL から src/data のマスタファイルを出力する。
// （postgres.xlsm / enemy.xlsm / calendar.xlsm の出力マクロと同じ形式）
//
//   node scripts/export-data.js                    すべて出力
//   node scripts/export-data.js skillList enemyList  指定したものだけ出力
//   node scripts/export-data.js --check [名前...]   書き込まず、今のファイルとの差だけ表示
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
    styleList: rows(`select * from character_style order by style_id`),

    skillList: rows(`
        select distinct skill_id, skill_name, chara_id, style_id, cost_type, use_cost
             , skill_element, skill_active, skill_kind, skill_attribute, conditions, conditions_id
          from skill_list
         order by skill_id`),

    skillAttack: rows(`
        select a.attack_id, a.skill_id
             , b.skill_name || case when a.name_add = '' then '' else '(' || a.name_add || ')' end as attack_name
             , b.chara_id, b.style_id, c.ref_status_1, c.ref_status_2, c.ref_status_3
             , a.attack_element, a.min_power, a.max_power, a.hit_count, a.destruction, a.param_limit
             , a.hp_damege, a.dp_damege, b.max_lv, a.range_area, a.damege_distribution
             , a.change_trigger, a.change_attack_id, a.token_power_up, a.penetration
             , a.rest_dp, a.rest_sp, a.conditions, a.conditions_id
          from skill_attack a
         inner join skill_list b on a.skill_id = b.skill_id
         inner join attack_ref c on a.ref_kind = c.ref_kind
         order by a.attack_id`),

    skillEffect: rows(`
        select a.effect_id, b.skill_id, a.effect_type, a.effect_no, a.effect_size, a.effect_unit
             , a.effect_limit, a.effect_count, a.effect_turn, a.element, b.chara_id, b.style_id
             , b.skill_name || case when a.name_add = '' then '' else '(' || a.name_add || ')' end as buff_name
             , a.min_power, a.max_power, a.param_limit, a.max_lv
             , a.attack_id1 as skill_attack1, a.attack_id2 as skill_attack2
             , a.range_area, a.target_element, a.conditions, a.conditions_id, a.first_only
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
             , effect_unit, effect_limit, effect_count, element, conditions, conditions_id
          from skill_passive
         order by skill_id`),

    abilityList: rows(`
        select distinct ability_id, ability_name, ability_explan, ability_short_explan
             , activation_place, physical, element, target_element
          from ability
         order by ability_id`),

    abilityEffect: rows(`
        select ability_id, range_area, activation_timing, effect_type, effect_no, effect_size
             , effect_unit, effect_limit, effect_count, element, conditions, conditions_id, first_only
          from ability
         order by ability_id, effect_type`),

    resonanceList: rows(`
        select distinct resonance_id, resonance_name, resonance_text
          from resonance
         order by resonance_id`),

    resonanceEffect: rows(`
        select resonance_id, item_no, effect_type, effect_no
             , effect_limit_0, effect_limit_1, effect_limit_2, effect_limit_3, effect_limit_4
             , activation_timing, activation_place, conditions, conditions_id
          from resonance
         order by resonance_id, item_no`),

    buffKind: rows(`
        select distinct buff_kbn, replace_name, buff_name, buff_icon, duplication
          from buff_kind
         order by buff_kbn`),

    buffEffect: rows(`
        select buff_kbn, effect_type, effect_no, effect_size, activation_place
             , ref_status_1, ref_status_2, conditions, conditions_id
          from buff_kind
         order by buff_kbn, effect_type`),

    enemyList: rows(`select * from enemy order by enemy_class, enemy_class_no`),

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

function runQuery(name, sql) {
    const result = spawnSync("psql", PSQL_ARGS, {
        input: sql + ";\n",
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, PGCLIENTENCODING: "UTF8" },
    });
    if (result.error) throw new Error(`psql を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`${name}: ${result.stderr.trim()}`);
    const lines = result.stdout.replace(/\r\n/g, "\n").split("\n").filter((line) => line !== "");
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
