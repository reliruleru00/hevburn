import React, { useState, useMemo, useReducer, useRef, useLayoutEffect, useCallback, useDeferredValue } from "react";
import { useStyleList } from "components/StyleListProvider";
import { getEnemyInfo, } from "utils/common";
import AttackList from "./AttackList";
import CharaStatus from "./CharaStatus";
import ContentsArea from "./ContentsArea";
import OtherSetting from "./OtherSetting";
import PredictionScore from "./PredictionScore";
import DamageResult from "./DamageResult";
import BuffArea from "./BuffArea";
import { DamageStateContext } from "./DamageStateContext";
import { ENEMY_CLASS } from "utils/const";
import * as common from "utils/common";
import { getDamageResult, getEnemyResist } from "components/dmgCalc/logic/damage";
import { getCharaIdToMember } from "components/dmgCalc/logic/member";
import { loadSavedFreeEnemies } from "utils/enemy";
import { generateBuffAbilityPassiveLists, generateResonanceList, getAttackUpBuffs, getCriticalBuffs, getDefenseDownBuffs } from "components/dmgCalc/logic/buffCandidates";
import { applyChecked, buildBuffSettingMap, createAbilitySettingMap, createPassiveSettingMap, getBuffEntryKey } from "components/dmgCalc/logic/buffSettings";
import { getEffectSize, getResistDownEffectSize } from "components/dmgCalc/logic/effectSize";

// 敵を設定し、敵に関する状態を初期化する。enemyInfo を省略すると現在の敵のまま初期化する（タクティクス変更時）
const setEnemy = (state, action) => {
    const enemy = action.enemyInfo ?? state.enemyInfo;
    const maxDamageRateUp = getMaxDamageRate(state.strongBreak, state.superDown, action.tactics, action.burst);
    return {
        ...state,
        enemyInfo: enemy,
        hpRate: 100,
        dpRate: Array(enemy.max_dp.split(",").length).fill(0),
        damageRate: Number(enemy.destruction_limit) + maxDamageRateUp,
        maxDamageRate: Number(enemy.destruction_limit),
        strongBreak: false,
        superDown: false,
        correction: Object.fromEntries(Object.keys(state.correction).map(k => [k, 0])),
        physicalDown: [0, 0, 0, 0],
    };
};

const setDp = (state, action) => {
    const { index, value } = action;
    const newDpRate = state.dpRate.map((_, i) => {
        if (i > index) return 0;
        if (i === index) return value;
        return 100;
    });
    return {
        ...state,
        dpRate: newDpRate,
        hpRate: value > 0 ? 100 : state.hpRate,
        damageRate: 100,
    };
};

const setCollect = (state, action) => {
    const updated = Object.fromEntries(Object.keys({ ...state.correction }).map(k => [k, 0]))
    let collectDamageRate = 0;
    for (let i = 1; i <= 5; i++) {
        const kind = action.grade[`effect_kind${i}`];
        if (kind) {
            const size = action.grade[`effect_size${i}`];
            const conditions = action.grade[`conditions${i}`];
            updated[kind] = size;
            if (kind === "destruction_limit") {
                collectDamageRate = state.enemyInfo.destruction_limit + updated.destruction_limit;
            }
            if (kind === "defense_rate") {
                updated[kind] = {
                    size: size,
                    conditions: conditions
                }
            }
        }
    }
    let newMaxDamageRateUp = getMaxDamageRate(state.strongBreak, state.superDown, action.tactics, action.burst);
    let newMaxDamageRate = collectDamageRate + newMaxDamageRateUp;
    let newDamageRate = newMaxDamageRate < state.damageRate ? newMaxDamageRate : state.damageRate;
    return {
        ...state,
        correction: updated,
        maxDamageRate: collectDamageRate,
        damageRate: newDamageRate,
        score: { ...state.score, totalGradeRate: action.totalGradeRate }
    };
};

const getMaxDamageRate = (strongBreak, superDown, tactics, burst) => {
    let tacticsBonus = 0;
    if (tactics > 0 && burst) {
        tacticsBonus = 300;
    }
    let rateUp = 0;
    if (strongBreak) {
        rateUp += 300;
    }
    if (superDown) {
        rateUp += 300;
    }
    return Math.max(tacticsBonus, rateUp);
};

const reducer = (state, action) => {
    switch (action.type) {
        case "SET_ENEMY": return setEnemy(state, action);
        case "SET_HP": return { ...state, hpRate: action.value };
        case "SET_DP": return setDp(state, action);
        case "RESET_DP": return { ...state, dpRate: Array(state.enemyInfo.max_dp.split(",").length).fill(0), };
        case "SET_DAMAGE_RATE": {
            let value = Number(action.value);
            const maxDamageRateUp = getMaxDamageRate(state.strongBreak, state.superDown, action.tactics, action.burst);
            return {
                ...state,
                maxDamageRate: state.maxDamageRate,
                damageRate: Math.min(value, state.maxDamageRate + maxDamageRateUp),
                dpRate: value > 100 ? Array(state.enemyInfo.max_dp.split(",").length).fill(0) : state.dpRate,
            };
        }
        case "MAX_DAMAGE_RATE": {
            const base = Number(action.enemyInfo.destruction_limit || 0);
            const correction = Number(state.correction.destruction_limit || 0);
            const maxDamageRateUp = getMaxDamageRate(action.strongBreak, state.superDown, action.tactics, action.burst);
            return {
                ...state,
                enemyInfo: action.enemyInfo,
                maxDamageRate: base + correction,
                damageRate: base + correction + maxDamageRateUp,
                dpRate: Array(state.enemyInfo.max_dp.split(",").length).fill(0),
            };
        }
        case "STRONG_BREAK": {
            const base = Number(state.enemyInfo.destruction_limit || 0);
            const correction = Number(state.correction.destruction_limit || 0);
            const maxDamageRateUp = getMaxDamageRate(action.checked, state.superDown, action.tactics, action.burst);
            return {
                ...state,
                strongBreak: action.checked,
                maxDamageRate: base + correction,
                damageRate: base + correction + maxDamageRateUp,
                dpRate: Array(state.enemyInfo.max_dp.split(",").length).fill(0),
            };
        }
        case "SUPER_DOWN": {
            const base = Number(state.enemyInfo.destruction_limit || 0);
            const correction = Number(state.correction.destruction_limit || 0);
            const maxDamageRateUp = getMaxDamageRate(state.strongBreak, action.checked, action.tactics, action.burst);
            return {
                ...state,
                superDown: action.checked,
                maxDamageRate: base + correction,
                damageRate: base + correction + maxDamageRateUp,
                dpRate: Array(state.enemyInfo.max_dp.split(",").length).fill(0),
            };
        }
        case "UPDATE_ENEMY":
            return {
                ...state,
                enemyInfo: action.enemyInfo
            };

        case "SET_SCORE_LV":
            return {
                ...state,
                enemyInfo: {
                    ...state.enemyInfo,
                    enemy_stat: action.status,
                    max_dp: action.max_dp,
                    max_hp: action.max_hp
                },
                score: { ...state.score, lv: action.lv }
            };

        case "SET_SCORE_TURN":
            return { ...state, score: { ...state.score, turnCount: action.turn } };

        case "SET_SCORE_HALF":
            return { ...state, score: { ...state.score, half: action.half } };

        case "RESET_COLLECT":
            return {
                ...state,
                correction: Object.fromEntries(Object.keys(state.correction).map(k => [k, 0])),
                score: { ...state.score, totalGradeRate: 0, half: action.half },
            };

        case "SET_COLLECT": {
            return setCollect(state, action)
        }

        case "SET_TEARS_OF_DREAMS":
            return {
                ...state,
                hard: { ...state.hard, tearsOfDreams: action.value }
            };

        case "SET_SKULL_FEATHER_DEFFENSE_DOWN":
            return {
                ...state,
                hard: { ...state.hard, skullFeatherDeffense: action.value }
            };

        case "SET_BONUS_ELEMENT":
            return {
                ...state,
                hardEx: { ...state.hardEx, bonusElement: action.value }
            };

        case "SET_PHYSICAL_DOWN": {
            const newPhysical = [0, 0, 0, 0];
            newPhysical[action.element] = Number(action.value);
            return {
                ...state,
                physicalDown: newPhysical,
            };
        }

        default: return state;
    }
};

// 敵の初期値を決める（初回描画時のみ呼ぶ）
const getInitialEnemyData = () => {
    // 保存済みの自由入力敵をマスタに反映してから読み込む
    loadSavedFreeEnemies();

    let enemyClass = Number(localStorage.getItem("enemy_class")) || 1;
    let enemySelect = Number(localStorage.getItem("enemy_select")) || 1;

    let info = getEnemyInfo(enemyClass, enemySelect);

    // undefined の場合は 1,1 に強制
    if (!info) {
        enemyClass = 1;
        enemySelect = 1;
        localStorage.setItem("enemy_class", "1");
        localStorage.setItem("enemy_select", "1");
        info = getEnemyInfo(enemyClass, enemySelect);
    }

    return { enemyClass, enemySelect, info };
};

// 選択中の部隊からタクティクスの初期値を決める（初回描画時のみ呼ぶ）
const getInitialTactics = () => {
    let initialTactics = 0;
    const troopsNo = Number(localStorage.getItem("select_troops") || 0);
    for (let i = 0; i < 6; i++) {
        const styleId = Number(localStorage.getItem(`troops_${troopsNo}_${i}`));
        initialTactics = Math.max(initialTactics, common.styleIdToTactics(styleId));
    }
    return initialTactics;
};

// reducer の初期 state を作る（useReducer の第3引数として初回のみ呼ばれる）。
// タクティクスによる破壊率上限の補正も含めるため、最後に SET_ENEMY と同じ初期化を通す。
const createInitialState = ({ enemyInfo, tactics }) =>
    setEnemy(createBaseState(enemyInfo), { enemyInfo, tactics, burst: true });

const createBaseState = (initEnemyInfo) => ({
    enemyInfo: initEnemyInfo,
    hpRate: 100,
    dpRate: Array(initEnemyInfo.max_dp.split(",").length).fill(0),
    damageRate: initEnemyInfo.destruction_limit,
    maxDamageRate: initEnemyInfo.destruction_limit,
    strongBreak: false,
    superDown: false,
    score: {
        lv: 40,
        turnCount: 1,
        totalGradeRate: 0,
        half: 1,
    },
    correction: {
        physical_1: 0,
        physical_2: 0,
        physical_3: 0,
        element_0: 0,
        element_1: 0,
        element_2: 0,
        element_3: 0,
        element_4: 0,
        element_5: 0,
        hp_rate: 0,
        dp_rate: 0,
        destruction_limit: 0,
        destruction_resist: 0,
    },
    hard: {
        tearsOfDreams: 0,
        skullFeatherDeffense: 0,
    },
    hardEx: {
        bonusElement: [false, false, false, false, false, false],
    },
    physicalDown: [0, 0, 0, 0],
});

// 変更分がないときの共有オブジェクト（書き換えないこと）
const EMPTY_ENTRIES = Object.freeze({});

const DamageCalculation = () => {
    const { styleList } = useStyleList();
    const [attackInfo, setAttackInfo] = useState(undefined);
    const [selectAttackSkillLv, setSelectAttackSkillLv] = useState(undefined);

    // 初期データ取得（初回描画時のみ）
    const [initialEnemyData] = useState(getInitialEnemyData);
    const [initialTactics] = useState(getInitialTactics);

    // 状態管理
    const [enemyClass, setEnemyClass] = useState(initialEnemyData.enemyClass);
    const [enemySelect, setEnemySelect] = useState(initialEnemyData.enemySelect);
    // reducerState には resistDown を持たない（選択中のバフから描画時に計算して state に合成する）
    const [reducerState, dispatch] = useReducer(reducer, { enemyInfo: initialEnemyData.info, tactics: initialTactics }, createInitialState);

    const [selectBuffKeyMap, setSelectBuffKeyMap] = useState({});
    // 利用者が変えたバフ設定（skill_lv、collect）だけを持つ。buffGroup が作り直されたら破棄する
    const [buffOverrides, setBuffOverrides] = useState({ group: null, entries: {} });
    // 利用者が変えたアビリティ/パッシブのチェックだけを持つ。既定値が作り直されたら破棄する
    const [abilityOverrides, setAbilityOverrides] = useState({ base: null, checked: {} });
    const [passiveOverrides, setPassiveOverrides] = useState({ base: null, checked: {} });

    const [tactics, setTacticsValue] = useState(initialTactics);
    const [burst, setBurstValue] = useState(true);

    const [otherSetting, setOtherSetting] = useState({
        ring: "0",
        earring: "0",
        chain: "0",
        overdrive: "0",
        collect: {
            statDown: 0,
            statUp: 0,
        },
    });
    const [damageOption, setDamageOption] = useState({
        attackUp: 0,
        criticalRateUp: 0,
        criticalDamageUp: 0,
        attackUpEffectUp: 0,
        defenseDownEffectUp: 0,
        damageRateUp: 0,
        physicalDown: 0,
        elementDown: 0,
        funnelUp: 0,
        enemyDefenseRate: 100,
    });

    let attackCharaId = attackInfo?.chara_id;
    let selectList = styleList.selectStyleList.concat(styleList.subStyleList).map(style => {
        return style?.styleInfo.style_id + style?.exclusionSkillList.map(skill => skill).join(',');
    }).join(',');

    let limitList = styleList.selectStyleList.map(style => {
        const limitCount = style?.limitCount ?? "";
        return `${limitCount}`;
    }).join(',');

    let supportList = styleList.selectStyleList.map(style => {
        const styleId = style?.support?.styleInfo?.style_id ?? "";
        const limitCount = style?.support?.limitCount ?? "";
        return `${styleId},${limitCount}`;
    }).join(',');

    // バフ・アビリティ・パッシブの候補。isWeak/isDp には依存しない（耐性ダウンの選択 → isWeak → 候補、の循環を作らないため）
    const { buffGroup, abilityList, passiveList } = useMemo(() => {
        return generateBuffAbilityPassiveLists(styleList, attackInfo, tactics, burst);
        // styleList/attackInfo は下の値が変わったときだけ見直す（ステータス入力のたびにバフ設定を初期化しないため。従来どおり）
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attackInfo?.attack_id, attackInfo?.servantCount, limitList, selectList, tactics, burst]);

    const resonanceList = useMemo(() => {
        return generateResonanceList(styleList);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attackInfo?.attack_id, selectList, supportList]);

    // ---- アビリティ/パッシブ設定（既定値 + 利用者の変更分） ----
    // 既定値はアビリティ候補・攻撃キャラ・限界突破数が変わったときだけ作り直し、そのとき変更分も破棄する。
    // 既定値が styleList から読むのは各メンバーの限界突破数だけなので、ステータス入力ではチェックを初期化しない。
    const abilityDefaults = useMemo(
        () => createAbilitySettingMap(abilityList, styleList, attackCharaId),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [abilityList, limitList, attackCharaId]);
    const abilitySettingMap = useMemo(
        () => abilityOverrides.base === abilityDefaults ? applyChecked(abilityDefaults, abilityOverrides.checked) : abilityDefaults,
        [abilityDefaults, abilityOverrides]);
    const passiveDefaults = useMemo(() => createPassiveSettingMap(passiveList), [passiveList]);
    const passiveSettingMap = useMemo(
        () => passiveOverrides.base === passiveDefaults ? applyChecked(passiveDefaults, passiveOverrides.checked) : passiveDefaults,
        [passiveDefaults, passiveOverrides]);

    // ---- バフ設定（候補 + 利用者の変更分 + 効果量） ----
    // 効果量の計算（getEffectSize）が読む state の項目だけで作り直す。HP/DP/破壊率の変更では再計算しない
    const effectState = useMemo(() => reducerState,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [reducerState.enemyInfo, reducerState.correction, reducerState.hard, reducerState.hardEx, reducerState.score]);
    const buffEntries = buffOverrides.group === buffGroup ? buffOverrides.entries : EMPTY_ENTRIES;
    // 前回の結果。値が変わらない設定は同じオブジェクトを使い回し、React.memo の子を再描画させない
    const prevBuffSettingMapRef = useRef(null);
    const buffSettingMap = useMemo(() => {
        const effectArgument = {
            styleList, state: effectState, abilitySettingMap, passiveSettingMap, resonanceList, tactics, burst, damageOption,
        };
        const result = buildBuffSettingMap(buffGroup, buffEntries, (setting) => {
            const memberInfo = getCharaIdToMember(styleList, setting.buffInfo.use_chara_id);
            return getEffectSize(effectArgument, setting.buffInfo, setting, memberInfo);
        }, prevBuffSettingMapRef.current);
        prevBuffSettingMapRef.current = result;
        return result;
    }, [buffGroup, buffEntries, styleList, effectState, abilitySettingMap, passiveSettingMap, resonanceList, tactics, burst, damageOption]);

    // ---- 耐性ダウン（選択中のバフから計算） ----
    const attackElement = attackInfo?.attack_element;
    const resistDownSize = attackInfo
        ? getResistDownEffectSize({ selectBuffKeyMap, buffSettingMap, attackInfo, damageOption, state: reducerState }, attackElement)
        : 0;
    const state = useMemo(() => {
        const resistDown = [0, 0, 0, 0, 0, 0];
        if (attackElement !== undefined) {
            resistDown[attackElement] = Number(resistDownSize);
        }
        return { ...reducerState, resistDown };
    }, [reducerState, attackElement, resistDownSize]);

    // 元々BUFFAREAの計算
    let isElement = false;
    let isWeak = false;
    let isDamageRate = Number(state.maxDamageRate) !== Number(state.damageRate);
    if (attackInfo) {
        isElement = attackInfo.attack_element;
        const [physicalResist, elementResist] = getEnemyResist(attackInfo, state);
        isWeak = physicalResist * elementResist > 10000;
    }
    let isDp = Number(state.dpRate[0]) !== 0;

    // バフ欄の定義。選択中の部隊は、スタイル構成（selectList/supportList）が変わったときだけ見直す。
    const attackUpBuffs = useMemo(() => {
        return getAttackUpBuffs(isElement, isWeak, isDamageRate, attackInfo, styleList.selectStyleList);
        // attackInfo は chara_id、selectStyleList はスタイル構成しか使わないため、それぞれの値で判定する
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isElement, isWeak, isDamageRate, attackCharaId, selectList, supportList]);
    const defDownBuffs = useMemo(() => {
        return getDefenseDownBuffs(isElement, isWeak, isDp, styleList.selectStyleList);
        // selectStyleList はキャラ構成しか使わないため、selectList で判定する
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isElement, isWeak, isDp, selectList]);
    const criticalBuffs = useMemo(() => getCriticalBuffs(isElement), [isElement]);

    // ---- 設定の更新（イベントハンドラから呼ぶ。参照は変わらない） ----
    const latestRef = useRef(null);
    useLayoutEffect(() => {
        latestRef.current = { buffGroup, abilityDefaults, passiveDefaults, selectBuffKeyMap, tactics, burst };
    });

    // タクティクス/バーストの変更。敵の状態（破壊率の上限など）も同じイベントで初期化する
    const setTactics = useCallback((value) => {
        const { tactics, burst } = latestRef.current;
        if (value === tactics) return;
        latestRef.current = { ...latestRef.current, tactics: value };
        setTacticsValue(value);
        dispatch({ type: "SET_ENEMY", tactics: value, burst });
    }, []);
    const setBurst = useCallback((value) => {
        const { tactics, burst } = latestRef.current;
        if (value === burst) return;
        latestRef.current = { ...latestRef.current, burst: value };
        setBurstValue(value);
        dispatch({ type: "SET_ENEMY", tactics, burst: value });
    }, []);

    // 現在の buffGroup に対する変更分を更新する。buffGroup が変わっていたら古い変更分は捨てる
    const updateBuffEntries = useCallback((updater) => {
        setBuffOverrides(prev => {
            const group = latestRef.current.buffGroup;
            const entries = prev.group === group ? prev.entries : EMPTY_ENTRIES;
            return { group, entries: updater(entries) };
        });
    }, []);

    // スキルレベル変更。1個目・2個目の両方に同じスキルレベルを反映する
    const setBuffSkillLv = useCallback((buffKindKey, buffKey, lv) => {
        updateBuffEntries(entries => {
            const newEntries = { ...entries };
            [0, 1].forEach(index => {
                const key = getBuffEntryKey(buffKindKey, index, buffKey);
                newEntries[key] = { ...newEntries[key], skill_lv: lv };
            });
            return newEntries;
        });
    }, [updateBuffEntries]);

    // 「詳細」での強化設定の変更
    const setBuffCollect = useCallback((buffKindKey, index, buffKey, item, value) => {
        updateBuffEntries(entries => {
            const key = getBuffEntryKey(buffKindKey, index, buffKey);
            const current = entries[key];
            return { ...entries, [key]: { ...current, collect: { ...(current?.collect ?? {}), [item]: value } } };
        });
    }, [updateBuffEntries]);

    const setAbilityChecked = useCallback((key, checked) => {
        setAbilityOverrides(prev => {
            const base = latestRef.current.abilityDefaults;
            const current = prev.base === base ? prev.checked : {};
            return { base, checked: { ...current, [key]: checked } };
        });
    }, []);

    const setPassiveChecked = useCallback((key, checked) => {
        setPassiveOverrides(prev => {
            const base = latestRef.current.passiveDefaults;
            const current = prev.base === base ? prev.checked : {};
            return { base, checked: { ...current, [key]: checked } };
        });
    }, []);

    const bulkSetting = useCallback((collect) => {
        setAttackInfo(prev => ({
            ...prev,
            collect: {
                ...prev.collect, // 既存の項目を保持
                ...collect,      // 渡された項目で上書き
            },
        }));
        // 選択欄が存在する位置のバフ設定にだけ一括設定を反映する
        const { buffGroup, selectBuffKeyMap } = latestRef.current;
        updateBuffEntries(entries => {
            const newEntries = { ...entries };
            Object.keys(buffGroup).forEach(buffKindKey => {
                buffGroup[buffKindKey].forEach((buffList, index) => {
                    if (!selectBuffKeyMap[buffKindKey] || selectBuffKeyMap[buffKindKey].length <= index) return;
                    buffList.forEach(buff => {
                        const key = getBuffEntryKey(buffKindKey, index, buff.key);
                        newEntries[key] = { ...newEntries[key], collect };
                    });
                });
            });
            return newEntries;
        });
    }, [updateBuffEntries]);

    // 子に渡す argument。state は入れない（HP/DP/破壊率の変更で、state を使わない CharaStatus/AttackList/BuffArea を
    // 再描画しないため）。state が必要なところは props か DamageStateContext から読む。
    // 関数はすべて参照が変わらないので、値が変わったときだけ作り直される
    const argument = useMemo(() => ({
        styleList, dispatch, otherSetting, setOtherSetting, tactics, setTactics, burst, setBurst,
        attackInfo, setAttackInfo,
        selectAttackSkillLv, setSelectAttackSkillLv,
        selectBuffKeyMap, setSelectBuffKeyMap,
        buffSettingMap, setBuffSkillLv, setBuffCollect,
        abilitySettingMap, setAbilityChecked,
        passiveSettingMap, setPassiveChecked,
        damageOption, setDamageOption,
        resonanceList, attackUpBuffs, defDownBuffs, criticalBuffs,
    }), [styleList, otherSetting, tactics, setTactics, burst, setBurst, attackInfo, selectAttackSkillLv,
        selectBuffKeyMap, buffSettingMap, setBuffSkillLv, setBuffCollect, abilitySettingMap, setAbilityChecked,
        passiveSettingMap, setPassiveChecked, damageOption, resonanceList, attackUpBuffs, defDownBuffs, criticalBuffs]);
    // 計算用（logic の関数に渡す）は state 入り
    const calcArgument = useMemo(() => ({ ...argument, state }), [argument, state]);

    // ダメージ計算は入力より優先度を下げる。入力中（スライダーのドラッグやステータスの入力）は前回の結果を表示したまま、
    // 入力の描画を先に済ませ、計算は後から行う。結果の表示（DamageResult/PredictionScore）は計算に使った state と揃える。
    const deferredArgument = useDeferredValue(calcArgument);
    const damageResult = useMemo(
        () => getDamageResult(deferredArgument, deferredArgument.selectAttackSkillLv), [deferredArgument]);
    const resultState = deferredArgument.state;

    return (
        <DamageStateContext.Provider value={state}>
            <div className="damage_frame pt-3">
                <div className="display_area mx-auto">
                    <div className="status_area mx-auto">
                        <CharaStatus argument={argument} />
                        <AttackList argument={argument} />
                        <ContentsArea argument={argument} attackInfo={attackInfo} enemyClass={enemyClass}
                            enemySelect={enemySelect} setEnemyClass={setEnemyClass} setEnemySelect={setEnemySelect}
                            state={state} dispatch={dispatch} />
                        <OtherSetting attackInfo={attackInfo} enemyClass={enemyClass}
                            otherSetting={otherSetting} setOtherSetting={setOtherSetting} bulkSetting={bulkSetting} />
                        {(enemyClass === ENEMY_CLASS.SCORE_ATTACK || enemyClass === ENEMY_CLASS.SCORE_ATTACK_EX) && damageResult ?
                            <PredictionScore damageResult={damageResult} state={resultState} enemyClass={enemyClass} />
                            : null
                        }
                    </div>
                    <BuffArea argument={argument}
                        buffGroup={buffGroup} abilityList={abilityList} passiveList={passiveList} resonanceList={resonanceList}
                        isWeak={isWeak} isDp={isDp} selectList={selectList} tactics={tactics} burst={burst}
                        enemyName={state.enemyInfo.enemy_name} />
                </div>
                <DamageResult damageResult={damageResult} state={resultState} dispatch={dispatch} />
            </div>
        </DamageStateContext.Provider>
    );
}

export default DamageCalculation;
