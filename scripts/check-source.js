// DB の character_style・skill_list を、元データ（hbr.quest）と照合して違いを表示する。DB もファイルも書き換えない。
//
//   node scripts/check-source.js            照合する
//   node scripts/check-source.js --refresh  今日すでに確認していても、元データの更新日を確認し直す
//   node scripts/check-source.js --offline  通信せず、保存済みの元データで照合する
//
// 元データの取得: 更新日（latest.json）の確認は 1 日 1 回まで。前回より新しいときだけ JSON を取得し直す。
// 取得した JSON は scripts/.cache/ に保存する（git には入れない）。
//
// 行の対応は source_id（元データの id）で取る。違いがあれば終了コード 1、エラーなら 2 で終わる。
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const CACHE_DIR = path.join(__dirname, ".cache");
const STATE_FILE = path.join(CACHE_DIR, "state.json");
const SOURCE_URL = "https://master.hbr.quest/v1/";
// latest.json のうち、スタイルとスキルの更新に関わる日付
const DATE_KEYS = ["styles", "evolved", "mSkills", "updated"];

// 確認済みで、違っていてよいもの。「対象の番号:項目」→ 理由
const KNOWN_STYLE = {
    "177:source_id": "カレンちゃん側の行。元データでは 176 に含まれる",
    "145:jewel_type": "元データが空欄",
    "184:jewel_type": "元データが空欄",
};
const KNOWN_SKILL = {
    "1:source_id": "共通の行動（通常攻撃）",
    "2:source_id": "共通の行動（なし）",
    "3:source_id": "共通の行動（追撃）",
    "4:source_id": "共通の行動（指揮行動）。元データではキャラごとに分かれている",
    "5:source_id": "共通の行動（自動追撃）",
    "8001:source_id": "独自の行",
    "8002:source_id": "独自の行",
    "8003:source_id": "独自の行",
    "8004:source_id": "独自の行",
    "9999:source_id": "共通の行動（行動無し）",
    "662:style_id": "カレンちゃん側（177）の行に付けている",
};
// 元データにあって DB にないスキル
const KNOWN_MISSING_SKILL = {
    46004218: "裂斬（消費SP0・Lv1。扱いは保留）",
    46450002: "ダメージリミッター（オーブ。扱いは保留）",
};

const RARITY = { SSR: 0, SS: 1, S: 2, A: 3 };
const ROLE = {
    Attacker: 1, Breaker: 2, Blaster: 3, Healer: 4, Buffer: 5, Debuffer: 6, Defender: 7, Admiral: 8, Rider: 9,
};
const ELEMENT = { Fire: 1, Ice: 2, Thunder: 3, Light: 4, Dark: 5, Void: 6 };
const JEWEL = {
    "スキルダメージの威力を上げる": 1,
    "回復スキルの効果量を上げる": 2,
    "スキル攻撃力アップの効果量を上げる": 3,
    "デバフスキルの効果量を上げる": 4,
    "CRT率上昇スキルの効果量を上げる": 5,
    "挑発・注目状態：ダメージ軽減": 6,
    "ダメージ軽減": 7,
};
const KIND = { EX_EXCLUSIVE: 1, EX_GENERATE: 2, MASTER: 5, ORB: 7 };
// skill_attribute → 条件を満たしたときの消費 SP
const REDUCED_COST = {
    11: (cost) => Math.ceil(cost / 2),
    12: () => 0,
    13: (cost) => cost - 3,
    14: (cost) => cost - 4,
    15: (cost) => cost - 5,
    16: (cost) => cost - 6,
    17: (cost) => cost - 7,
};

async function fetchText(name) {
    const response = await fetch(`${SOURCE_URL}${name}.json`, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`${name}.json を取得できません（${response.status}）`);
    const text = await response.text();
    JSON.parse(text); // 壊れたものを保存しない
    return text;
}

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD
const cacheFile = (name) => path.join(CACHE_DIR, `${name}.json`);
const readCache = (name) => JSON.parse(fs.readFileSync(cacheFile(name), "utf8"));

async function loadSource({ refresh, offline }) {
    const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};
    const hasCache = ["styles", "skills"].every((name) => fs.existsSync(cacheFile(name)));
    if (offline && !hasCache) throw new Error("保存済みの元データがありません。--offline を外して実行してください");

    if (!offline && (refresh || !hasCache || state.checkedAt !== today())) {
        const latest = JSON.parse(await fetchText("latest"));
        const sourceDate = [latest.date, ...DATE_KEYS.map((key) => latest[key]?.ud)]
            .filter(Boolean).map((date) => date.slice(0, 19)).sort().pop();
        if (!sourceDate) throw new Error("latest.json から更新日を読めません");
        if (!hasCache || !state.sourceDate || sourceDate > state.sourceDate) {
            console.log(`元データを取得します（更新日 ${state.sourceDate ?? "なし"} → ${sourceDate}）`);
            // 片方だけ新しくならないよう、両方取得してから書き込む
            const texts = await Promise.all(["styles", "skills"].map(fetchText));
            fs.mkdirSync(CACHE_DIR, { recursive: true });
            ["styles", "skills"].forEach((name, i) => fs.writeFileSync(cacheFile(name), texts[i], "utf8"));
            state.sourceDate = sourceDate;
        }
        state.checkedAt = today();
        fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 4) + "\n", "utf8");
    }
    console.log(`元データの更新日: ${state.sourceDate}（最後の確認: ${state.checkedAt}）`);
    return { styles: readCache("styles"), skills: readCache("skills") };
}

// パスワードは pgpass.conf から読まれるので、ここには書かない
function selectAll(table, key) {
    const result = spawnSync("psql", ["-X", "-w", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
        "-h", "localhost", "-d", "postgres", "-U", "postgres", "-f", "-"], {
        input: `select json_agg(t order by ${key}) from ${table} t;\n`,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, PGCLIENTENCODING: "UTF8", PGOPTIONS: "-c default_transaction_read_only=on" },
    });
    if (result.error) throw new Error(`psql を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`${table}: ${result.stderr.trim()}`);
    return JSON.parse(result.stdout);
}

// 違いを集める。known にあるものは「確認済み」として数だけ数える
function createReport(known) {
    const used = new Set();
    const lines = [];
    return {
        lines,
        compare(id, name, column, db, source) {
            if ((db ?? null) === (source ?? null)) return;
            if (known[`${id}:${column}`]) {
                used.add(`${id}:${column}`);
                return;
            }
            lines.push(`${id} ${name}: ${column} ${db ?? "(空欄)"} → ${source ?? "(空欄)"}`);
        },
        add: (line) => lines.push(line),
        knownCount: () => used.size,
        unused: () => Object.keys(known).filter((key) => !used.has(key)),
    };
}

// in_date（UTC）を日本の日付にする
const toJapanDate = (text) => {
    const date = new Date(`${text.slice(0, 19).replace(" ", "T")}Z`);
    return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
};
// 前後の空白と、波ダッシュの文字コードの違いは無視する
const normalizeName = (text) => text.trim().replace(/〜/g, "～");

function checkStyles(dbStyles, styles) {
    const report = createReport(KNOWN_STYLE);
    const byId = new Map(styles.map((style) => [style.id, style]));
    const charaLabel = new Map();
    const resonance = new Map();

    // 片方の値に、もう片方の値が 2 つ以上対応していたら違いとする
    const checkPair = (map, key, value, message) => {
        if (!map.has(key)) map.set(key, value);
        else if (map.get(key) !== value) report.add(`${message}（${map.get(key)} / ${value}）`);
    };

    dbStyles.forEach((db) => {
        const { style_id: id, style_name: name } = db;
        const source = byId.get(db.source_id);
        if (!source) {
            report.compare(id, name, "source_id", db.source_id ?? "未設定", "元データにない");
            return;
        }
        const jewel = source.growth_abi?.n;
        const compare = (column, value) => report.compare(id, name, column, db[column], value);
        compare("style_name", source.name.trim());
        compare("image_url", source.image.replace(/\.webp$/, ""));
        compare("rarity", RARITY[source.tier] ?? `不明（${source.tier}）`);
        compare("role", ROLE[source.role] ?? `不明（${source.role}）`);
        compare("element", ELEMENT[source.elements[0]] ?? 0);
        compare("element2", ELEMENT[source.elements[1]]);
        compare("jewel_type", jewel ? JEWEL[jewel] ?? `不明（${jewel}）` : null);
        compare("release_date", toJapanDate(source.in_date));
        checkPair(charaLabel, `chara_id ${db.chara_id}`, source.chara_label, `${id} ${name}: chara_id ${db.chara_id} のキャラが違う`);
        checkPair(charaLabel, source.chara_label, db.chara_id, `${id} ${name}: ${source.chara_label} の chara_id が違う`);
        // 共鳴は番号の付け方が違うので、あるかどうかと、同じ共鳴が同じ番号かどうかを見る
        if (Boolean(source.resonance) !== (db.ability_resonance !== null)) {
            compare("ability_resonance", source.resonance || null);
        } else if (source.resonance) {
            checkPair(resonance, source.resonance, db.ability_resonance, `${id} ${name}: ${source.resonance} の ability_resonance が違う`);
        }
    });

    const ids = new Set(dbStyles.map((db) => db.source_id));
    styles.filter((style) => !ids.has(style.id)).forEach((style) =>
        report.add(`DB にない: ${style.id} ${style.name}（${style.tier}、${style.chara_label}、${toJapanDate(style.in_date)}）`));
    return report;
}

// 属性の切り替えなどで、スキルの中に入っているスキルの名前
function innerNames(value, names = []) {
    if (Array.isArray(value)) value.forEach((item) => innerNames(item, names));
    else if (value && typeof value === "object") {
        if ("sp_cost" in value) names.push(normalizeName(value.name));
        Object.values(value).forEach((item) => innerNames(item, names));
    }
    return names;
}

function checkSkills(dbSkills, skills, dbStyles, styles) {
    const report = createReport(KNOWN_SKILL);
    const byId = new Map(skills.map((skill) => [skill.id, skill]));
    const dbStyleBySource = new Map(dbStyles.map((db) => [db.source_id, db]));
    const styleCount = new Map();
    dbStyles.forEach((db) => styleCount.set(db.chara_id, (styleCount.get(db.chara_id) ?? 0) + 1));
    // スキル → 習得するスタイル
    const owner = new Map();
    styles.forEach((style) => style.skills.forEach((skill) => owner.set(skill.id, style)));
    const rowCount = new Map();
    dbSkills.forEach((db) => rowCount.set(db.source_id, (rowCount.get(db.source_id) ?? 0) + 1));

    dbSkills.forEach((db) => {
        const { skill_id: id, skill_name: name } = db;
        const source = byId.get(db.source_id);
        if (!source) {
            report.compare(id, name, "source_id", db.source_id ?? "未設定", "元データにない");
            return;
        }
        const compare = (column, value) => report.compare(id, name, column, db[column], value);

        // 行を分けたスキルは「(火)」などが付くか、中に入っているスキルの名前になっている
        const names = [normalizeName(source.name)];
        let dbName = normalizeName(name);
        if (rowCount.get(db.source_id) > 1) {
            names.push(...innerNames(source.parts));
            dbName = dbName.replace(/\([^)]*\)$/, "");
        }
        if (!names.includes(dbName)) compare("skill_name", source.name);

        const isMaster = source.label.includes("Masterly");
        const isOrb = source.label.startsWith("Accessory");
        const isEx = /Skill5\d(Ev\d)?$/.test(source.label);
        const isPassive = Boolean(source.passive);
        compare("skill_active", isPassive ? 1 : 0);

        // 消費。SP 以外を消費するスキルは、元データの消費が 0 で、DB では種類を分けて持つ
        if (!isPassive) {
            const cost = source.sp_cost === -1 ? 99 : source.sp_cost;
            if (source.interval_turn > 0) {
                compare("cost_type", "CT");
                compare("use_cost", source.interval_turn);
            } else if (source.consume_type === "Sp" && ["OD", "DP"].includes(db.cost_type)) {
                const rate = source.desc.match(/ODゲージを(\d+)%消費/);
                if (cost !== 0) compare("cost_type", "SP");
                else if (rate) compare("use_cost", Number(rate[1]));
            } else {
                compare("cost_type", { Sp: "SP", Ep: "EP", Token: "TK" }[source.consume_type] ?? `不明（${source.consume_type}）`);
                compare("use_cost", cost);
            }
            // 条件で消費が変わるもの
            if (source.overwrite_cond) {
                const reduced = REDUCED_COST[db.skill_attribute]?.(db.use_cost);
                if (reduced !== source.overwrite) {
                    report.compare(id, name, "skill_attribute", `条件を満たすと消費 ${reduced ?? "変化なし"}`, `消費 ${source.overwrite}`);
                }
            }
        }

        const style = owner.get(source.id);
        const dbStyle = style && dbStyleBySource.get(style.id);
        // ほかのスタイルでも使える EX（ジェネライズ）。スキル Lv の上限は +3、強化後（Ev）は +7
        const isGenerate = isEx && Boolean(style?.generalize);
        // 没入は 1 つの行動を属性ごとの行に分けている
        if (!source.label.endsWith("Reinforced")) {
            compare("max_lv", source.max_level + (isGenerate ? (source.label.includes("Ev") ? 7 : 3) : 0));
        }

        // スタイルが 1 つだけのキャラは、専用でもそうでなくても結果が同じなので見ない
        const isOnlyStyle = dbStyle && styleCount.get(dbStyle.chara_id) === 1;
        if (dbStyle) {
            compare("chara_id", dbStyle.chara_id);
            if (!isOnlyStyle) compare("style_id", source.is_restricted && !isGenerate ? dbStyle.style_id : 0);
        }
        if (isMaster) compare("skill_kind", KIND.MASTER);
        else if (isOrb) compare("skill_kind", KIND.ORB);
        else if (isOnlyStyle) {
            if ([KIND.EX_EXCLUSIVE, KIND.EX_GENERATE].includes(db.skill_kind) !== isEx) compare("skill_kind", isEx ? KIND.EX_EXCLUSIVE : 0);
        } else compare("skill_kind", isGenerate ? KIND.EX_GENERATE : isEx ? KIND.EX_EXCLUSIVE : 0);
    });

    const ids = new Set(dbSkills.map((db) => db.source_id));
    let knownMissing = 0;
    skills.filter((skill) => !ids.has(skill.id) && !skill.label.endsWith("CommandBuff")).forEach((skill) => {
        if (KNOWN_MISSING_SKILL[skill.id]) knownMissing++;
        else report.add(`DB にない: ${skill.id} ${skill.name}（${skill.label}、${toJapanDate(skill.in_date)}）`);
    });
    return { ...report, knownCount: () => report.knownCount() + knownMissing };
}

async function main() {
    const args = process.argv.slice(2);
    const unknown = args.filter((arg) => !["--refresh", "--offline"].includes(arg));
    if (unknown.length > 0) throw new Error(`不明な引数: ${unknown.join(", ")}`);

    const { styles, skills } = await loadSource({ refresh: args.includes("--refresh"), offline: args.includes("--offline") });
    const dbStyles = selectAll("character_style", "style_id");
    const dbSkills = selectAll("skill_list", "skill_id");
    const reports = [
        ["character_style", dbStyles.length, checkStyles(dbStyles, styles)],
        ["skill_list", dbSkills.length, checkSkills(dbSkills, skills, dbStyles, styles)],
    ];
    reports.forEach(([table, count, report]) => {
        console.log(`■ ${table}: ${count} 行、違い ${report.lines.length} 件（DB → 元データ）、確認済みの違い ${report.knownCount()} 件`);
        report.lines.forEach((line) => console.log(`    ${line}`));
        // 違いがなくなった確認済みの項目は、一覧から消せる
        report.unused().forEach((key) => console.log(`    （確認済みの一覧の ${key} は、もう違いがありません）`));
    });
    if (reports.some(([, , report]) => report.lines.length > 0)) process.exitCode = 1;
}

main().catch((e) => {
    console.error(e.message);
    process.exitCode = 2;
});
