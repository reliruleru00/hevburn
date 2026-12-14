// DB の character_style・skill_list・skill_attack・skill_effect を、元データ（hbr.quest）と照合して違いを表示する。DB もファイルも書き換えない。
//
//   node scripts/check-source.js            照合する
//   node scripts/check-source.js --refresh  今日すでに確認していても、元データの更新日を確認し直す
//   node scripts/check-source.js --offline  通信せず、保存済みの元データで照合する
//
// 元データの取得: 更新日（latest.json）の確認は 1 日 1 回まで。前回より新しいときだけ JSON を取得し直す。
// 取得した JSON は scripts/.cache/ に保存する（git には入れない）。
//
// 行の対応は source_id（元データの id）で取る。攻撃と効果は元データに行の番号がないので、
// 同じスキルの中で、種類が同じでいちばん近いものと比べる（条件 conditions は書き方が違うので比べない）。
// 違いがあれば終了コード 1、エラーなら 2 で終わる。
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
    "9999:source_id": "共通の行動（行動無し）",
    "662:style_id": "カレンちゃん側（177）の行に付けている",
    "834:skill_kind": "裂斬。元データに専用の印はないが、習得ツリーになく、神威のスタイルだけのスキルとして扱う",
};
// 元データにあって DB にないスキル
const KNOWN_MISSING_SKILL = {
    46450002: "ダメージリミッター（オーブ。扱いは保留）",
};

// 攻撃は attack_id、効果は effect_id（行がないものは「skill <skill_id>」）
const KNOWN_ATTACK = {
    "259:attack_element": "没入で付く属性。元データでは無属性のまま",
    "260:attack_element": "没入で付く属性。元データでは無属性のまま",
    "261:attack_element": "没入で付く属性。元データでは無属性のまま",
};
const KNOWN_EFFECT = {
    "2304:effect_size": "初回の 75% を、いつもの 25%（2303）と初回だけの 50% に分けている",
    "3316:効果": "次のターンのSPを 3 にする効果。シミュレーターは固有の処理で反映する",
    "3329:効果": "次のターンのSPを 10 にする効果。シミュレーターは固有の処理で反映する",
    "491:効果": "トークン 10 個のときの士気。アビリティによる効果をスキルに付けている",
    "3613:効果": "追加ターン。アビリティによる効果をスキルに付けている",
    "209:効果": "追加ターン。アビリティによる効果をスキルに付けている",
    "435:効果": "追加ターン。アビリティによる効果をスキルに付けている",
    "440:効果": "追加ターン。アビリティによる効果をスキルに付けている",
    "441:効果": "追加ターン。アビリティによる効果をスキルに付けている",
    "638:effect_turn": "2～5ターンの抽選。決まった値がないので空欄",
    "skill 494:効果 8/16": "切り替え前のスキル（493）の効果。そちらに登録している",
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
// 対象（range_area）
const RANGE = {
    Field: 0, Single: 1, All: 2, AllySingle: 3, AllyFront: 4, AllySub: 5, AllyBack: 5, AllyAll: 6, Self: 7,
    AllyAllWithoutSelf: 8, AllyFrontWithoutSelf: 10, AllySingleWithoutSelf: 11,
};
const KIND = { NORMAL: 0, EX_EXCLUSIVE: 1, EX_GENERATE: 2, NORMAL_EXCLUSIVE: 3, MASTER: 5, ORB: 7 };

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
            if (source.overwrite_cond) compare("reduced_cost", source.overwrite);
        }

        const style = owner.get(source.id);
        const dbStyle = style && dbStyleBySource.get(style.id);
        // ほかのスタイルでも使える EX（ジェネライズ）。スキル Lv の上限は +3、強化後（Ev）は +7
        const isGenerate = isEx && Boolean(style?.generalize);
        // 没入は 1 つの行動を属性ごとの行に分けている
        if (!source.label.endsWith("Reinforced")) {
            compare("max_lv", source.max_level + (isGenerate ? (source.label.includes("Ev") ? 7 : 3) : 0));
        }

        // マスター・オーブには習得元のスタイルがない
        if (dbStyle) {
            compare("chara_id", dbStyle.chara_id);
            compare("style_id", dbStyle.style_id);
        }
        if (isMaster) compare("skill_kind", KIND.MASTER);
        else if (isOrb) compare("skill_kind", KIND.ORB);
        else if (isEx) {
            // スタイルが 1 つだけのキャラは、専用でもジェネライズでも結果が同じなので見ない
            const isOnlyStyle = dbStyle && styleCount.get(dbStyle.chara_id) === 1;
            if (!(isOnlyStyle && [KIND.EX_EXCLUSIVE, KIND.EX_GENERATE].includes(db.skill_kind))) {
                compare("skill_kind", isGenerate ? KIND.EX_GENERATE : KIND.EX_EXCLUSIVE);
            }
        } else compare("skill_kind", source.is_restricted ? KIND.NORMAL_EXCLUSIVE : KIND.NORMAL);
    });

    const ids = new Set(dbSkills.map((db) => db.source_id));
    let knownMissing = 0;
    skills.filter((skill) => !ids.has(skill.id) && !skill.label.endsWith("CommandBuff")).forEach((skill) => {
        if (KNOWN_MISSING_SKILL[skill.id]) knownMissing++;
        else report.add(`DB にない: ${skill.id} ${skill.name}（${skill.label}、${toJapanDate(skill.in_date)}）`);
    });
    return { ...report, knownCount: () => report.knownCount() + knownMissing };
}

// ---- 攻撃と効果 ----

const round = (value) => Math.round(value * 100) / 100;
const percent = (value) => round((value ?? 0) * 100);
const toRange = (target) => RANGE[target] ?? `不明（${target}）`;
const toElement = (part) => ELEMENT[part.elements[0]] ?? 0;

// スキルの中の部品（parts）を、条件や切り替えで中に入っているスキルの分も含めて集める。
// owner は部品を持つスキル（Hit の配分は、攻撃の部品ではなくスキル側にあることが多い）
function collectParts(skill, found = []) {
    skill.parts.forEach((part) => {
        found.push({ part, owner: skill });
        if (Array.isArray(part.strval)) part.strval.filter((inner) => inner?.parts).forEach((inner) => collectParts(inner, found));
    });
    return found;
}

// 候補のうち、違いがいちばん少ないものとの違いを返す。want は 列 → 元データの値
function closest(db, wants) {
    const isSame = (a, b) => (typeof b === "number" && a !== null ? Math.abs(a - b) < 0.0101 : (a ?? null) === (b ?? null));
    return wants
        .map((want) => Object.entries(want).filter(([column, value]) => !isSame(db[column] ?? null, value)))
        .sort((a, b) => a.length - b.length)[0];
}

const groupBySkill = (rows) => rows.reduce((map, row) => map.set(row.skill_id, [...(map.get(row.skill_id) ?? []), row]), new Map());

const ATTACK_PARTS = ["AttackSkill", "DamageRateChangeAttackSkill", "PenetrationCriticalAttack", "TokenAttack",
    "AttackByOwnDpRate", "AttackBySp"];
// 攻撃力の参照ステータス（元データの parameters）
const REF_KIND = {
    "str2,dex1": "STR", "str1,dex1": "AVG", "str1,dex2": "DEX", wis1: "INT", con1: "CON", str1: "STO", luk1: "LUK",
};

// 攻撃の部品を skill_attack の列の値にする。条件で威力が変わる攻撃は、条件を満たしたときの分も返す
function toAttacks({ part, owner }) {
    const hits = part.hits?.length ? part.hits : owner.hits ?? [];
    const distribution = hits.map((hit) => percent(hit.power_ratio));
    const isEven = distribution.every((value) => Math.abs(value - distribution[0]) < 0.02);
    const refs = Object.entries(part.parameters).filter(([, value]) => value).map((entry) => entry.join("")).join(",");
    const isPenetration = part.skill_type === "PenetrationCriticalAttack";
    const attack = {
        ref_kind: REF_KIND[refs] ?? `不明（${refs}）`,
        attack_element: toElement(part),
        min_power: part.power[0],
        max_power: part.power[1],
        param_limit: part.diff_for_max,
        hit_count: hits.length || owner.hit_count,
        destruction: part.multipliers.dr,
        hp_damege: percent(part.multipliers.hp - 1),
        dp_damege: percent(part.multipliers.dp - 1),
        range_area: toRange(part.target_type),
        // 均等なら空欄
        damege_distribution: isEven ? null : distribution.join(","),
        token_power_up: part.skill_type === "TokenAttack" ? 1 : null,
        penetration: isPenetration ? percent(part.value[0]) : null,
        // 1 は DP が高いほど、2 は低いほど威力が上がる
        rest_dp: part.skill_type === "AttackByOwnDpRate" ? (part.value[0] < part.value[1] ? 1 : 2) : null,
        rest_sp: part.skill_type === "AttackBySp" ? 1 : null,
    };
    if (part.skill_type !== "DamageRateChangeAttackSkill") return [attack];
    const [destruction, rate] = part.value;
    return [attack, { ...attack, min_power: part.power[0] * rate, max_power: part.power[1] * rate, destruction }];
}

function checkAttacks(dbAttacks, dbSkills, skills) {
    const report = createReport(KNOWN_ATTACK);
    const byId = new Map(skills.map((skill) => [skill.id, skill]));
    const bySkill = groupBySkill(dbAttacks);
    dbSkills.forEach(({ skill_id: skillId, skill_name: name, source_id: sourceId, skill_active: active }) => {
        const source = byId.get(sourceId);
        const rows = bySkill.get(skillId) ?? [];
        // 通常攻撃や追撃を変えるパッシブは、攻撃として登録していない
        if (!source || active === 1) return;
        const attacks = collectParts(source).filter(({ part }) => ATTACK_PARTS.includes(part.skill_type)).flatMap(toAttacks);
        if ((attacks.length > 0) !== (rows.length > 0)) {
            report.compare(`skill ${skillId}`, name, "攻撃", rows.length > 0 ? "あり" : "なし", attacks.length > 0 ? "あり" : "なし");
            return;
        }
        rows.forEach((db) => {
            // 均等な配分は、書いてあっても空欄でもよい
            const values = db.damege_distribution?.split(",").map(Number) ?? [];
            const row = { ...db, damege_distribution: values.every((value) => Math.abs(value - values[0]) < 0.02) ? null : values.join(",") };
            const label = `${name}${db.name_add ? `(${db.name_add})` : ""}`;
            closest(row, attacks).forEach(([column, value]) => report.compare(db.attack_id, label, column, row[column], value));
        });
    });
    return report;
}

// 効果の種類（元データの skill_type）→ DB の "effect_type/effect_no"。
// ここにない種類（防御力アップ、攻撃力ダウン、スタン、状態異常など）は DB に登録していないので比べない
const isEternal = (part) => part.effect.exitCond === "Eternal";
const EFFECT_KIND = {
    AttackUp: (part) => (isEternal(part) ? "8/62" : toElement(part) ? "8/1" : "8/0"),
    AttackUpByToken: () => "8/62",
    MindEye: () => "8/2",
    DamageRateUp: () => "8/5",
    CriticalRateUp: (part) => (toElement(part) ? "8/8" : "8/6"),
    CriticalDamageUp: (part) => (toElement(part) ? "8/9" : "8/7"),
    BuffCharge: () => "8/10",
    FightingSpirit: () => "8/14",
    Misfortune: () => "8/15",
    Funnel: () => "8/16",
    RecoilRandom: () => "8/24",
    GiveAttackBuffUp: () => "8/28",
    GiveDebuffUp: () => "8/29",
    ArrowCherryBlossoms: () => "8/30",
    EternalOath: () => "8/31",
    DoubleActionExtraSkill: () => "8/32",
    Babied: () => "8/33",
    Diva: () => "8/36",
    Shredding: () => "8/37",
    BIYamawakiServant: () => "8/39",
    ShadowClone: () => "8/41",
    Curry: () => "8/44",
    Shchi: () => "8/45",
    Steak: () => "8/53",
    Gelato: () => "8/54",
    DimSum: () => "8/57",
    Tea: () => "8/61",
    Sprightly: () => "8/64",
    HymnBlessing: () => "8/69",
    AttackUpRangeByAllDamageRate: () => "8/101",
    DefenseDown: (part) => {
        const isOnlyDp = part.multipliers.hp === 0;
        if (isOnlyDp) return isEternal(part) ? "22/19" : "22/18";
        if (toElement(part)) return isEternal(part) ? "22/22" : "22/4";
        return isEternal(part) ? "22/21" : "22/3";
    },
    Fragile: (part) => (isEternal(part) ? "22/48" : "22/5"),
    ResistDown: (part) => (isEternal(part) ? "22/20" : "22/23"),
    Provoke: () => "22/25",
    Cover: () => "22/27",
    Hacking: () => "22/35",
    Undermine: () => "22/55",
    Zone: () => "7",
    HealSp: () => "12",
    HealSpByToken: () => "12",
    HealSpRandom: () => "12",
    HealDp: () => "13/0",
    HealDpRate: () => "13/0",
    RegenerationDp: () => "13/1",
    ReviveDp: () => "13/2",
    ReviveDpRate: () => "13/2",
    HealDpByDamage: () => "13/3",
    OverDrivePointUp: () => "14",
    OverDrivePointDown: () => "14",
    OverDrivePointUpByToken: () => "14",
    Morale: () => "16",
    Disaster: () => "23",
    Infantilized: () => "24",
    AdditionalTurn: () => "28",
    TokenSet: () => "30",
    LuckUpValue: () => "36",
    SummersEndTerritory: () => "40",
    HealEp: () => "52",
    Venom: () => "57",
    RemoveDebuff: () => "90",
};
const toEffectKey = ({ effect_type: type, effect_no: no }) => {
    if ([8, 22].includes(type)) return `${type}/${no}`;
    if (type === 13) return `13/${no ?? 0}`;
    return String(type === 29 ? 28 : type); // 追加ターンは、追加ターン中を除くかどうかで 28 と 29 に分けている
};
// 効果量がスキル Lv とステータスで変わるバフ・デバフ（min_power・max_power・param_limit・max_lv を比べる）
const POWER_EFFECTS = ["8/0", "8/1", "8/2", "8/6", "8/7", "8/8", "8/9", "8/10",
    "22/3", "22/4", "22/5", "22/18", "22/19", "22/20", "22/21", "22/22", "22/23", "22/48"];
const ELEMENT_EFFECTS = ["7", "8/1", "8/8", "8/9", "22/4", "22/20", "22/22", "22/23"];
const ATTACK_BUFFS = ["8/0", "8/1", "8/2", "8/5", "8/6", "8/7", "8/8", "8/9", "8/10", "8/12", "8/16"];

// 効果の部品を skill_effect の列の値にする
function toEffect({ part }, db, dbSkill, hasAttack) {
    const key = EFFECT_KIND[part.skill_type](part);
    const { exitCond, exitVal } = part.effect;
    const isTurn = ["PlayerTurnEnd", "EnemyTurnEnd"].includes(exitCond);
    const [min, max] = part.power;
    const want = {};
    if (!["7", "14", "40"].includes(key)) want.range_area = toRange(part.target_type);
    if (/^Ally|^Self/.test(part.target_type)) {
        const element = part.target_condition?.match(/IsNatureElement\((\w+)\)(==0)?/);
        want.target_element = element ? (element[2] ? 10 : 0) + ELEMENT[element[1]] || null : null;
    }
    if (ELEMENT_EFFECTS.includes(key)) want.element = toElement(part);
    // 挑発・注目・闘志・厄は、ターン数が effect ではなく power にある
    if (["22/25", "22/27", "8/14", "8/15"].includes(key)) want.effect_turn = max || min;
    // 継続回復は、敵のターンの終わりで数えるので 1 多い
    else if (key === "13/1") want.effect_turn = exitVal[0] - 1;
    else if (/^(7|8|22|57|36)(\/|$)/.test(key)) want.effect_turn = (isTurn && exitVal[0]) || null;

    if (POWER_EFFECTS.includes(key)) {
        // 固定の値は effect_size だけに入れる
        if (db.effect_size !== null && db.min_power === null) want.effect_size = percent(max || min);
        else Object.assign(want, { min_power: percent(min), max_power: percent(max || min), param_limit: part.diff_for_max });
        want.max_lv = part.growth.some(Boolean) ? dbSkill.max_lv : 1;
    } else if (key.startsWith("13/")) {
        const isRate = ["HealDpRate", "ReviveDpRate", "HealDpByDamage"].includes(part.skill_type);
        if (isRate) want.effect_size = percent(min);
        else Object.assign(want, { min_power: min, max_power: max, param_limit: part.diff_for_max });
        // 上限突破の上限（%）
        want.effect_limit = percent(part.value[0]) || null;
        want.max_lv = part.growth.some(Boolean) ? dbSkill.max_lv : 1;
    } else if (key === "8/16") {
        // Hit 数がステータスで変わるものは、最大の数
        want.effect_count = max || min;
        want.effect_size = percent(part.value[0]);
    } else if (key === "7") want.effect_size = percent(min) - 100;
    else if (part.skill_type === "HealSpRandom") want.effect_size = part.value[0];
    else if (part.skill_type === "HealSp") want.effect_size = min;
    else if (part.skill_type === "OverDrivePointUp") want.effect_size = percent(max || min);
    else if (part.skill_type === "OverDrivePointDown") want.effect_size = -percent(min);
    else if (["16", "23", "24", "30", "52", "57"].includes(key)) want.effect_size = Math.max(min, max);

    const hitTypes = (part.hits ?? []).map((hit) => hit.type);
    if (hasAttack && ATTACK_BUFFS.includes(key) && hitTypes.length > 0) want.attack_timing = hitTypes.includes("After") ? 2 : 1;
    return want;
}

function checkEffects(dbEffects, dbAttacks, dbSkills, skills) {
    const report = createReport(KNOWN_EFFECT);
    const byId = new Map(skills.map((skill) => [skill.id, skill]));
    const bySkill = groupBySkill(dbEffects);
    const attackSkills = new Set(dbAttacks.map((db) => db.skill_id));
    dbSkills.filter((db) => db.skill_active === 0).forEach((dbSkill) => {
        const { skill_id: skillId, skill_name: name } = dbSkill;
        const source = byId.get(dbSkill.source_id);
        if (!source) return;
        const parts = collectParts(source).filter(({ part }) => EFFECT_KIND[part.skill_type])
            // 味方・自分の防御力ダウンと、敵の攻撃力アップは登録していない
            .filter(({ part }) => !(part.skill_type === "DefenseDown" && /^Ally|^Self/.test(part.target_type)))
            .filter(({ part }) => !(part.skill_type === "AttackUp" && ["Single", "All"].includes(part.target_type)))
            .map((found) => ({ ...found, key: EFFECT_KIND[found.part.skill_type](found.part) }));
        const rows = bySkill.get(skillId) ?? [];
        rows.forEach((db) => {
            const label = `${name}${db.name_add ? `(${db.name_add})` : ""} 効果 ${toEffectKey(db)}`;
            const same = parts.filter(({ key }) => key === toEffectKey(db));
            if (same.length === 0) {
                report.compare(db.effect_id, label, "効果", "あり", "なし");
                return;
            }
            // 「自分と味方単体」（range_area 9）は、元データでは 2 つに分かれている
            const isSelfAndUnit = ["Self", "AllySingleWithoutSelf"].every((target) => same.some(({ part }) => part.target_type === target));
            const row = db.range_area === 9 && isSelfAndUnit ? { ...db, range_area: RANGE.AllySingleWithoutSelf } : db;
            closest(row, same.map((found) => toEffect(found, row, dbSkill, attackSkills.has(skillId))))
                .forEach(([column, value]) => report.compare(db.effect_id, label, column, db[column], value));
        });
        const dbKeys = new Set(rows.map(toEffectKey));
        new Set(parts.map(({ key }) => key).filter((key) => !dbKeys.has(key))).forEach((key) =>
            report.compare(`skill ${skillId}`, name, `効果 ${key}`, "なし", "あり"));
    });
    return report;
}

async function main() {
    const args = process.argv.slice(2);
    const unknown = args.filter((arg) => !["--refresh", "--offline"].includes(arg));
    if (unknown.length > 0) throw new Error(`不明な引数: ${unknown.join(", ")}`);

    const { styles, skills } = await loadSource({ refresh: args.includes("--refresh"), offline: args.includes("--offline") });
    const dbStyles = selectAll("character_style", "style_id");
    const dbSkills = selectAll("skill_list", "skill_id");
    const dbAttacks = selectAll("skill_attack", "attack_id");
    const dbEffects = selectAll("skill_effect", "effect_id");
    const reports = [
        ["character_style", dbStyles.length, checkStyles(dbStyles, styles)],
        ["skill_list", dbSkills.length, checkSkills(dbSkills, skills, dbStyles, styles)],
        ["skill_attack", dbAttacks.length, checkAttacks(dbAttacks, dbSkills, skills)],
        ["skill_effect", dbEffects.length, checkEffects(dbEffects, dbAttacks, dbSkills, skills)],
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
