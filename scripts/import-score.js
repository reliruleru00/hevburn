// スコアアタックの敵を、元データ（hbr.quest の score_attack.json）から DB に入れる。
//
//   node scripts/import-score.js              DB にあるスコアアタック（enemy_class 6）と、開催中の回を取り込む
//   node scripts/import-score.js 106 107      指定した回（#の番号）だけ取り込む（DB にない回は敵を足す）
//   node scripts/import-score.js --check      DB を書き換えず、入れる値と DB との違いだけ表示する
//   node scripts/import-score.js --refresh    今日すでに確認していても、latest.json を取得し直す
//   node scripts/import-score.js --offline    通信せず、保存済みのファイルで取り込む
//
// 1 回を敵 1 体（enemy の sub_no が回の番号）にし、難易度は enemy_level に入れる（EX、Lv40〜Lv21。初期値は Lv40）。
// 難易度ごとの DP・HP は enemy_level_gauge、予測スコアの値（難易度スコア、ダメージ上限、ダメージ係数、
// ノーブレイクボーナス）も enemy_level に入れる。enemy・enemy_gauge の行は、初期値（Lv40）の値にする。
// EX のある回（ex.battle）は EX も難易度に入れる（破壊係数・破壊率上限が通常と違えば enemy_level に入れる）。
// ボーナス（bonus）は元データで入れ直す。EX は通常と同じボーナスを使う。
// グレード（grade）の名前と効果は利用者が手で入れる（サイトの名前は正しくない）ので書き換えない。
// グレードのない回だけ、名前を仮に元データの名前にして、効果なし（grade_none 1）で入れる。
//
// score_attack.json（約 6MB）は、latest.json のスコアアタックの更新日（score.ud）が、前に取得したときより新しいときだけ取得し直す。
// latest.json の確認は 1 日 1 回まで（scripts/.cache/。確認した日は state.json の latestCheckedAt）。
// 取り込んだあとは export-data.js で enemyList・scoreBonus・scoreGrade を出力し、
// enemy.xlsm の enemy・enemy_gauge シートは「全取得」で DB に合わせる。
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const CACHE_DIR = path.join(__dirname, ".cache");
const STATE_FILE = path.join(CACHE_DIR, "state.json");
const LATEST_FILE = path.join(CACHE_DIR, "latest.json");
const SCORE_FILE = path.join(CACHE_DIR, "score_attack.json");
const LATEST_URL = "https://master.hbr.quest/v1/latest.json";
const SCORE_URL = "https://master.hbr.quest/v1/score_attack.json";
const PSQL_ARGS = ["-X", "-w", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-d", "postgres", "-U", "postgres", "-f", "-"];

// スコアアタックの enemy_class（src/utils/const.js の ENEMY_CLASS.SCORE_ATTACK）
const ENEMY_CLASS = 6;
// 難易度に入れる Lv の範囲（大きい順に並べる）と、敵を選んだときの Lv
const LV_MIN = 21;
const LV_MAX = 40;
const DEFAULT_LV = 40;

// 耐性の名前 → enemy の列。値は 100 − 元データの値（-150 → 250）
const RESIST_COLUMN = {
    Slash: "physical_1", Stab: "physical_2", Strike: "physical_3",
    Fire: "element_1", Ice: "element_2", Thunder: "element_3", Light: "element_4", Dark: "element_5", Void: "element_0",
};
// ボーナスの種類 → bonus の conditions と bonus_no
const BONUS_COLUMN = {
    Fire: ["element_1", 1], Ice: ["element_2", 2], Thunder: ["element_3", 3], Light: ["element_4", 4], Dark: ["element_5", 5],
    Slash: ["physical_1", 6], Stab: ["physical_2", 7], Strike: ["physical_3", 8],
};
// Eシールドの属性 → enemy の列
const E_SHIELD_COLUMN = { Fire: "e_shield_element_1", Ice: "e_shield_element_2", Thunder: "e_shield_element_3", Light: "e_shield_element_4", Dark: "e_shield_element_5" };

// 元データの変換と違う値を使うもの（理由を付ける）
const KNOWN_RESIST = {
    // レッドクリムゾン・オルタナ: 元データは物理が 100（IgnorePenetration 付き）で、変換すると 0 になる。サイトはこれまでどおり 100
    100: { physical_1: 100, physical_2: 100, physical_3: 100 },
};

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD

const readState = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {});
const writeState = (state) => {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 4) + "\n", "utf8");
};

async function download(url, file) {
    const response = await fetch(url, { signal: AbortSignal.timeout(300000) });
    if (!response.ok) throw new Error(`${path.basename(file)} を取得できません（${response.status}）`);
    const text = await response.text();
    JSON.parse(text); // 壊れたものを保存しない
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, text, "utf8");
}

async function loadSource({ refresh, offline }) {
    const state = readState();
    if (offline) {
        if (!fs.existsSync(LATEST_FILE) || !fs.existsSync(SCORE_FILE)) throw new Error("保存済みのファイルがありません。--offline を外して実行してください");
    } else {
        if (refresh || !fs.existsSync(LATEST_FILE) || state.latestCheckedAt !== today()) {
            await download(LATEST_URL, LATEST_FILE);
            state.latestCheckedAt = today();
            writeState(state);
        }
        const scoreDate = JSON.parse(fs.readFileSync(LATEST_FILE, "utf8")).score?.ud;
        if (!fs.existsSync(SCORE_FILE) || state.scoreAttackDate !== scoreDate) {
            console.log("score_attack.json を取得します");
            await download(SCORE_URL, SCORE_FILE);
            state.scoreAttackDate = scoreDate;
            writeState(state);
        }
    }
    console.log(`latest.json（最後の確認: ${state.latestCheckedAt ?? "なし"}）、score_attack.json（スコアアタックの更新日: ${state.scoreAttackDate ?? "不明"}）`);
    return {
        latest: JSON.parse(fs.readFileSync(LATEST_FILE, "utf8")),
        scoreAttacks: JSON.parse(fs.readFileSync(SCORE_FILE, "utf8")),
    };
}

// 回の番号（名前の「#107」「#91 The lurking despair」から）
const scoreNumber = (sa) => Number((sa.name.match(/^#(\d+)/) || [])[1]) || null;

// 戦闘の最初の敵の位置（bn は回によって 0 番目が空）と、その敵
const firstSlot = (battle) => battle.bn.findIndex(Boolean);

// 戦闘のゲージ（削る順）。HP が複数ある敵は eg の hp に入っている（Eシールドだけの eg は hp が空で、HP は hl）
function battleGauges(battle, slot) {
    const eg = battle.eg?.[0];
    if (eg && Array.isArray(eg.hp) && eg.hp.length > 0) {
        const dp = [].concat(eg.dp ?? []).filter((value) => value > 0);
        return [...dp.map((value) => [1, value]), ...eg.hp.map((value) => [2, value])];
    }
    return [...(battle.dl[slot] > 0 ? [[1, battle.dl[slot]]] : []), [2, battle.hl[slot]]];
}

function resistOf(enemy) {
    const resist = Object.fromEntries(Object.values(RESIST_COLUMN).map((column) => [column, 100]));
    enemy.r.filter(([name]) => RESIST_COLUMN[name]).forEach(([name, value]) => { resist[RESIST_COLUMN[name]] = 100 - value; });
    return resist;
}

function eShieldOf(battle) {
    const shield = battle.eg?.[0];
    const columns = Object.fromEntries(Object.values(E_SHIELD_COLUMN).map((column) => [column, null]));
    if (!shield?.esp || !shield.eshield?.ele_list?.length) return { e_shield: null, ...columns };
    shield.eshield.ele_list.forEach((element) => { if (E_SHIELD_COLUMN[element]) columns[E_SHIELD_COLUMN[element]] = 1; });
    return { e_shield: shield.esp, ...columns };
}

function buildScore(sa) {
    const no = scoreNumber(sa);
    const battleAt = (d) => {
        const battle = sa.battles.find((b) => b.d === d);
        if (!battle) throw new Error(`#${no}: 難易度 ${d} が元データにありません`);
        return battle;
    };
    const top = battleAt(DEFAULT_LV);
    const slot = firstSlot(top);
    const enemy = top.bn[slot];
    const resist = { ...resistOf(enemy), ...(KNOWN_RESIST[no] ?? {}) };
    const calc = sa.score_calc;
    const levels = [];
    if (sa.ex?.battle) {
        const ex = sa.ex.battle;
        const exSlot = firstSlot(ex);
        const exEnemy = ex.bn[exSlot];
        const exResist = { ...resistOf(exEnemy), ...(KNOWN_RESIST[no] ?? {}) };
        const diff = Object.keys(resist).filter((column) => resist[column] !== exResist[column]);
        if (diff.length > 0) throw new Error(`#${no}: EX の耐性が通常と違います（${diff.join(", ")}）。難易度では表せません`);
        levels.push({
            name: "EX", isEx: true, stat: ex.rbl[exSlot], gauges: battleGauges(ex, exSlot),
            destruction: exEnemy.d[0] !== enemy.d[0] ? exEnemy.d[0] : null,
            destructionLimit: exEnemy.d[1] !== enemy.d[1] ? exEnemy.d[1] : null,
            levelBonus: sa.ex.score_calc.csb, damageLimit: sa.ex.score_calc.db,
            damageRate: sa.ex.score_calc.tmdc / sa.ex.score_calc.dbnc, noBreakBonus: null,
        });
    }
    for (let lv = LV_MAX; lv >= LV_MIN; lv--) {
        const battle = battleAt(lv);
        const s = firstSlot(battle);
        levels.push({
            name: `Lv${lv}`, isDefault: lv === DEFAULT_LV, stat: battle.rbl[s], gauges: battleGauges(battle, s),
            destruction: null, destructionLimit: null,
            levelBonus: battle.ds, damageLimit: battle.db, damageRate: calc.tmdc / battle.dbnc, noBreakBonus: battle.nbb,
        });
    }
    levels.forEach((level, i) => { level.no = i + 1; });
    const kinds = (level) => level.gauges.map(([kind]) => kind).join(",");
    const def = levels.find((level) => level.isDefault);
    const odd = levels.filter((level) => kinds(level) !== kinds(def));
    if (odd.length > 0) throw new Error(`#${no}: ゲージの種類の並びが Lv${DEFAULT_LV} と違う難易度があります（${odd.map((l) => l.name).join(", ")}）`);

    // ボーナス。前半・後半（グレードの開始日の順）の両方に、その期間のボーナスを入れる
    const halfStarts = [...new Set(sa.rules.map((rule) => rule.in_date))].sort();
    const bonus = [];
    const skipped = [];
    halfStarts.forEach((start, i) => {
        sa.bonus.filter((b) => b.in_date <= start && (!b.out_date || b.out_date > start)).forEach((b) => {
            if (!BONUS_COLUMN[b.type] || b.style) { skipped.push(`${b.type || b.style}（全能力+${b.status}）`); return; }
            const [conditions, bonusNo] = BONUS_COLUMN[b.type];
            bonus.push({ half: i + 1, bonusNo, conditions, size: b.status });
        });
    });
    bonus.sort((a, b) => a.half - b.half || a.bonusNo - b.bonusNo);
    const exBonusDiff = sa.ex?.bonus && JSON.stringify(sa.ex.bonus.map((b) => [b.type, b.status]))
        !== JSON.stringify(sa.bonus.map((b) => [b.type, b.status]));

    const grades = halfStarts.flatMap((start, i) => sa.rules.filter((rule) => rule.in_date === start)
        .map((rule, j) => ({ half: i + 1, gradeNo: j + 1, name: rule.name, rate: rule.grade })));
    return {
        no, name: enemy.n, count: top.bn.filter(Boolean).length, destruction: enemy.d[0], destructionLimit: enemy.d[1],
        resist, eShield: eShieldOf(top), levels, bonus, skipped: [...new Set(skipped)], exBonusDiff, grades,
        exGrades: sa.ex?.rules?.map((rule) => rule.grade) ?? [],
    };
}

const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`;
const sqlValue = (value) => (value == null ? "null" : typeof value === "string" ? sqlText(value) : String(value));

function buildSql(score) {
    const target = `(select enemy_class_no from enemy where enemy_class = ${ENEMY_CLASS} and sub_no = ${score.no})`;
    const def = score.levels.find((level) => level.isDefault);
    const enemyColumns = {
        enemy_name: score.name, enemy_stat: def.stat, destruction: score.destruction, destruction_limit: score.destructionLimit,
        ...score.resist, enemy_count: score.count, ...score.eShield,
    };
    const set = Object.entries(enemyColumns).map(([column, value]) => `${column} = ${sqlValue(value)}`).join(", ");
    return `
do $$ begin
    if (select count(*) from enemy where enemy_class = ${ENEMY_CLASS} and sub_no = ${score.no}) > 1 then
        raise exception 'enemy_class ${ENEMY_CLASS} に sub_no ${score.no} の行が複数あります';
    end if;
end $$;
insert into enemy (enemy_class, enemy_class_no, sub_no, ${Object.keys(enemyColumns).join(", ")})
select ${ENEMY_CLASS}, coalesce((select max(enemy_class_no) from enemy where enemy_class = ${ENEMY_CLASS}), 0) + 1, ${score.no},
       ${Object.values(enemyColumns).map(sqlValue).join(", ")}
 where not exists (select 1 from enemy where enemy_class = ${ENEMY_CLASS} and sub_no = ${score.no});
update enemy set ${set} where enemy_class = ${ENEMY_CLASS} and sub_no = ${score.no};
delete from enemy_gauge where enemy_class = ${ENEMY_CLASS} and enemy_class_no = ${target};
insert into enemy_gauge (enemy_class, enemy_class_no, gauge_no, gauge_kind, max_value) values
${def.gauges.map(([kind, value], i) => `    (${ENEMY_CLASS}, ${target}, ${i + 1}, ${kind}, ${value})`).join(",\n")};
delete from enemy_level_gauge where enemy_class = ${ENEMY_CLASS} and enemy_class_no = ${target};
delete from enemy_level where enemy_class = ${ENEMY_CLASS} and enemy_class_no = ${target};
insert into enemy_level (enemy_class, enemy_class_no, level_no, level_name, enemy_stat, is_default, is_ex
     , destruction, destruction_limit, level_bonus, damage_limit, damage_rate, no_break_bonus) values
${score.levels.map((l) => `    (${ENEMY_CLASS}, ${target}, ${l.no}, ${sqlText(l.name)}, ${l.stat}, ${l.isDefault ? 1 : "null"}, ${l.isEx ? 1 : "null"}`
        + `, ${sqlValue(l.destruction)}, ${sqlValue(l.destructionLimit)}, ${l.levelBonus}, ${l.damageLimit}, ${l.damageRate}, ${sqlValue(l.noBreakBonus)})`).join(",\n")};
insert into enemy_level_gauge (enemy_class, enemy_class_no, level_no, gauge_no, gauge_kind, max_value) values
${score.levels.flatMap((l) => l.gauges.map(([kind, value], i) => `    (${ENEMY_CLASS}, ${target}, ${l.no}, ${i + 1}, ${kind}, ${value})`)).join(",\n")};
delete from bonus where score_attack_no = ${score.no};
${score.bonus.length > 0 ? `insert into bonus (score_attack_no, half, bonus_no, conditions, effect_kind, effect_size) values
${score.bonus.map((b) => `    (${score.no}, ${b.half}, ${b.bonusNo}, ${sqlText(b.conditions)}, 'STAT_UP', ${b.size})`).join(",\n")};` : ""}
insert into grade (score_attack_no, half, grade_no, grade_name, grade_rate, grade_none
     , effect_kind1, conditions1, effect_kind2, conditions2, effect_kind3, conditions3, effect_kind4, conditions4, effect_kind5, conditions5)
select v.* from (values
${score.grades.map((g) => `    (${score.no}, ${g.half}, ${g.gradeNo}, ${sqlText(g.name)}, ${g.rate}, 1, '', '', '', '', '', '', '', '', '', '')`).join(",\n")}
) as v(score_attack_no, half, grade_no, grade_name, grade_rate, grade_none
     , effect_kind1, conditions1, effect_kind2, conditions2, effect_kind3, conditions3, effect_kind4, conditions4, effect_kind5, conditions5)
 where not exists (select 1 from grade where score_attack_no = ${score.no});
select 'enemy_class ${ENEMY_CLASS} enemy_class_no ' || ${target} || ': #${score.no} ' || ${sqlText(score.name)};
`;
}

function execSql(sql) {
    const result = spawnSync("psql", PSQL_ARGS, {
        input: sql,
        encoding: "utf8",
        env: { ...process.env, PGCLIENTENCODING: "UTF8" },
        maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) throw new Error(`psql を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(result.stderr.trim());
    return result.stdout.replace(/\r\n/g, "\n").split("\n").filter((line) => line !== "");
}

// DB の今の値（違いの表示用）
function readDb(numbers) {
    const list = numbers.join(", ");
    const lines = execSql(`
select json_build_object('no', e.sub_no, 'name', e.enemy_name, 'stat', e.enemy_stat, 'count', e.enemy_count
     , 'destruction', e.destruction, 'destruction_limit', e.destruction_limit
     , 'resist', json_build_object('physical_1', e.physical_1, 'physical_2', e.physical_2, 'physical_3', e.physical_3
         , 'element_1', e.element_1, 'element_2', e.element_2, 'element_3', e.element_3, 'element_4', e.element_4
         , 'element_5', e.element_5, 'element_0', e.element_0)
     , 'e_shield', e.e_shield
     , 'gauges', (select string_agg(g.gauge_kind || ':' || g.max_value, ',' order by g.gauge_no) from enemy_gauge g
                   where g.enemy_class = e.enemy_class and g.enemy_class_no = e.enemy_class_no)
     , 'bonus', (select string_agg(b.half || ':' || b.conditions || ':' || b.effect_size, ',' order by b.half, b.bonus_no)
                   from bonus b where b.score_attack_no = e.sub_no)
     , 'grades', (select string_agg(g.half || ':' || g.grade_rate, ',' order by g.half, g.grade_no)
                   from grade g where g.score_attack_no = e.sub_no))
  from enemy e
 where e.enemy_class = ${ENEMY_CLASS} and e.sub_no in (${list || "null"});`);
    return Object.fromEntries(lines.map((line) => JSON.parse(line)).map((row) => [row.no, row]));
}

function report(score, db) {
    const def = score.levels.find((level) => level.isDefault);
    const gauges = def.gauges.map(([kind, value]) => `${kind}:${value}`).join(",");
    const ex = score.levels.find((level) => level.isEx);
    console.log(`#${score.no} ${score.name}（${score.count} 体）破壊係数 ${score.destruction}、上限 ${score.destructionLimit}%`
        + `、Lv40 防御値 ${def.stat} ゲージ ${gauges}`
        + (ex ? `、EX 防御値 ${ex.stat} ゲージ ${ex.gauges.map(([k, v]) => `${k}:${v}`).join(",")}`
            + (ex.destructionLimit ? ` 上限 ${ex.destructionLimit}%` : "") : "、EX なし"));
    const notes = [];
    if (!db) {
        notes.push("DB にない回なので、敵を足します。グレードの名前と効果を入力してください");
    } else {
        if (db.name !== score.name) notes.push(`名前 ${db.name} → ${score.name}`);
        if (db.stat !== def.stat) notes.push(`防御値 ${db.stat} → ${def.stat}`);
        if (db.count !== score.count) notes.push(`体数 ${db.count} → ${score.count}`);
        if (db.destruction !== score.destruction || db.destruction_limit !== score.destructionLimit) {
            notes.push(`破壊係数・上限 ${db.destruction}/${db.destruction_limit} → ${score.destruction}/${score.destructionLimit}`);
        }
        Object.entries(score.resist).filter(([column, value]) => db.resist[column] !== value)
            .forEach(([column, value]) => notes.push(`${column} ${db.resist[column]} → ${value}`));
        if ((db.e_shield ?? null) !== score.eShield.e_shield) notes.push(`Eシールド ${db.e_shield ?? "なし"} → ${score.eShield.e_shield ?? "なし"}`);
        if (db.gauges !== gauges) notes.push(`ゲージ ${db.gauges ?? "なし"} → ${gauges}`);
        const bonus = score.bonus.map((b) => `${b.half}:${b.conditions}:${b.size}`).join(",");
        if ((db.bonus ?? "") !== bonus) notes.push(`ボーナス ${db.bonus ?? "なし"} → ${bonus}`);
        const rates = score.grades.map((g) => `${g.half}:${g.rate}`).join(",");
        if (!db.grades) {
            notes.push("グレードがないので仮の名前で入れます。名前と効果を入力してください");
        } else if (db.grades !== rates) {
            notes.push(`（確認）グレードの倍率が元データと違います（DB ${db.grades} / 元データ ${rates}）。グレードは書き換えません`);
        }
    }
    if (score.skipped.length > 0) notes.push(`（確認）入れないボーナス: ${score.skipped.join("、")}`);
    if (score.exBonusDiff) notes.push("（確認）EX のボーナスが通常と違います。EX も通常のボーナスを使います");
    notes.forEach((note) => console.log(`    ${note}`));
}

// EX のグレードは全回共通（score_attack_no 900）。元データの倍率と合うか調べる
function checkExGrades(scores) {
    const rates = execSql("select string_agg(grade_rate::text, ',' order by half, grade_no) from grade where score_attack_no = 900;")[0] ?? "";
    const common = rates.split(",").filter(Boolean);
    scores.filter((score) => score.exGrades.length > 0).forEach((score) => {
        const unique = [...new Set(score.exGrades.map(String))];
        if (unique.join(",") !== common.join(",")) {
            console.log(`（確認）#${score.no} の EX のグレードの倍率（${unique.join(",")}）が、共通の EX のグレード（900: ${common.join(",")}）と違います`);
        }
    });
}

async function main() {
    const args = process.argv.slice(2);
    const options = args.filter((arg) => arg.startsWith("--"));
    const unknown = options.filter((arg) => !["--check", "--refresh", "--offline"].includes(arg));
    if (unknown.length > 0) throw new Error(`不明な引数: ${unknown.join(", ")}`);
    const named = args.filter((arg) => !arg.startsWith("--")).map((arg) => Number(arg.replace(/^#/, "")));
    if (named.some((no) => !Number.isInteger(no) || no <= 0)) throw new Error(`回の番号が正しくありません: ${args.join(" ")}`);

    const { latest, scoreAttacks } = await loadSource({ refresh: options.includes("--refresh"), offline: options.includes("--offline") });
    const current = latest.score?.sa ? scoreNumber(latest.score.sa) : null;
    const inDb = execSql(`select sub_no from enemy where enemy_class = ${ENEMY_CLASS} and sub_no is not null order by sub_no;`).map(Number);
    const numbers = named.length > 0 ? named : [...new Set([...inDb, ...(current ? [current] : [])])].sort((a, b) => a - b);
    console.log(`開催中の回: #${current ?? "なし"}。取り込む回: ${numbers.map((no) => `#${no}`).join(" ")}`);

    const scores = numbers.map((no) => {
        const sa = scoreAttacks.find((s) => scoreNumber(s) === no);
        if (!sa) throw new Error(`#${no} が score_attack.json にありません`);
        return buildScore(sa);
    });
    const db = readDb(numbers);
    scores.forEach((score) => report(score, db[score.no]));
    checkExGrades(scores);
    if (options.includes("--check")) {
        console.log("（--check のため DB は書き換えていません）");
        return;
    }
    execSql(`begin;\n${scores.map(buildSql).join("\n")}\ncommit;`).forEach((line) => console.log(line));
    console.log("DB に入れました。node scripts/export-data.js enemyList scoreBonus scoreGrade で出力してください");
}

main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
});
