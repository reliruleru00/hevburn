// ユーザー操作の記録・反映と、ターンの複製・作り直し
import { ABILITY_TIMING, KB_NEXT } from "components/spodSim/const";
import { COST_TYPE, SKILL_ID, changeStyle } from "utils/const";
import { getSkillData, deepClone, getStyleData } from "utils/common";
import * as constants from "utils/const";
import * as common from "utils/common";
import skillList from "data/skillList";
import { startAction } from "./action";
import { getSpCost } from "./cost";
import { getOverDrive, refreshOverDrive, startOverDrive } from "./overDrive";
import { startTurn, setInitSkill } from "./turn";

// スキルデータ更新
export const skillUpdate = (turnData, skillId, placeNo) => {
    const unit = turnData.unitList.filter(unit => unit.placeNo === placeNo)[0];
    unit.selectSkillId = skillId;
    if (skillId !== 0) {
        const skillInfo = getSkillData(skillId);
        if (skillInfo.cost_type === COST_TYPE.TOKEN) {
            if (skillInfo.use_cost === 99) {
                unit.tokenCost = unit.token;
            }
        }
        unit.spCost = getSpCost(turnData, skillInfo, unit);
    } else {
        unit.spCost = 0;
    }
}

// ユーザ操作の取得
const updateUserOperation = (userOperationList, turnData) => {
    let filtered = userOperationList.filter((item) =>
        compareUserOperation(item, turnData) === 0
    );
    let userOperation = turnData.userOperation;
    if (filtered.length === 0) {
        turnData.userOperation.kbAction = KB_NEXT.ACTION;
        userOperationList.push(turnData.userOperation);
        // 表示確認用
        userOperationList.sort((a, b) => compareUserOperation(a, b));
    } else {
        userOperation = filtered[0];
        turnData.userOperation = userOperation;
    }
    userOperation.used = true;
}

export const changeStyleInfo = (unit, styleId) => {
    let styleInfo = getStyleData(styleId);
    unit.style.styleInfo = styleInfo;
    let member = unit.style;
    unit.skillList = skillList.filter(obj =>
        (obj.chara_id === member.styleInfo.chara_id || obj.chara_id === 0) &&
        (obj.style_id === member.styleInfo.style_id || obj.style_id === 0) &&
        obj.skill_active === 0 &&
        !member.exclusionSkillList.includes(obj.skill_id)
    ).map(obj => {
        const copiedObj = deepClone(obj);
        if (copiedObj.chara_id === 0) {
            copiedObj.chara_id = member.styleInfo.chara_id;
        }
        return copiedObj;
    });
    // アビリティ設定
    Object.values(ABILITY_TIMING).forEach(timing => {
        unit[`ability_${timing}`] = [];
    });
    let abilitylimitList = ["_orgn", "0", "00", "1", "3", "4", "5", "10"];
    if (member.limitCount === 2) {
        abilitylimitList = ["_orgn", "0", "00", "1", "2"];
    }
    abilitylimitList.forEach(numStr => {
        const num = parseInt(numStr, 10);
        if (styleInfo[`ability${numStr}`] && num <= member.limitCount) {
            let abilityInfo = common.getAbilityInfo(styleInfo[`ability${numStr}`]);
            if (!abilityInfo) {
                return;
            }
            let abilityList = common.getAbilityEffectList(styleInfo[`ability${numStr}`]);
            abilityList.forEach(abilityEffect => {
                abilityEffect = {
                    ...abilityEffect,
                    ...abilityInfo
                };
                unit[`ability_${abilityEffect.activation_timing}`].push(abilityEffect);
            });
        }
    });
}

// ユーザ操作をターンに反映
const reflectUserOperation = (turnData, isLoadMode) => {
    // 敵の数・フィールド（画面で変えたターンだけ値がある。スキルや OD の計算で使うので最初に反映する）
    if (turnData.userOperation.enemyCount != null) {
        turnData.enemyCount = turnData.userOperation.enemyCount;
    }
    if (turnData.userOperation.field != null) {
        turnData.field = turnData.userOperation.field;
    }
    // 固有状態
    const triggerKishin = turnData.userOperation.triggerKishin;

    // 配置変更
    turnData.unitList.forEach((unit) => {
        if (unit.blank) return;
        let operationPlaceNo = turnData.userOperation.placeStyle.findIndex((item) =>
            item === unit.style.styleInfo.style_id || item === changeStyle[unit.style.styleInfo.style_id]);
        let styleId = unit.style.styleInfo.style_id;
        let operationStyleId = turnData.userOperation.placeStyle[operationPlaceNo];
        // スタイル変更
        if (styleId !== operationStyleId) {
            changeStyleInfo(unit, operationStyleId);
        }
        // 配置変更
        if (operationPlaceNo >= 0) {
            if (turnData.additionalTurn) {
                if (!isLoadMode) {
                    if (operationPlaceNo !== unit.placeNo) {
                        setInitSkill(unit);
                        turnData.userOperation.placeStyle[operationPlaceNo] = turnData.userOperation.placeStyle[unit.placeNo];
                        turnData.userOperation.placeStyle[unit.placeNo] = unit.style.styleInfo.style_id;
                    }
                    return;
                }
            }
            unit.placeNo = operationPlaceNo;
        }
        // 鬼神状態
        if (styleId === constants.STYLE_ID.TEDUKA) {
            if (triggerKishin) {
                turnData.initAddOverDriveGauge = 15;
                if (!unit.kishinTurn) {
                    // 設定されてない場合の設定
                    unit.kishinTurn = 3
                } else if (unit.kishinTurn !== 3) {
                    // 既に設定済みの上書き
                    turnData.userOperation.triggerKishin = false;
                    turnData.initAddOverDriveGauge = 0;
                }
            }
        }
    })
    // オーバードライブ発動
    if (turnData.userOperation.triggerOverDrive && turnData.overDriveGauge > 100) {
        startOverDrive(turnData, turnData.userOperation.overDriveLevel);
    }
    // スキル設定
    turnData.unitList.forEach((unit) => {
        if (unit.blank) return;
        const skill = turnData.userOperation.selectSkill[unit.placeNo];
        const hasSkill = unit.skillList.some(obj => obj.skill_id === skill.skill_id);
        if (hasSkill && skill) {
            unit.buffTargetCharaId = skill.buffTargetCharaId;
            unit.buffEffectSelectType = skill.buffEffectSelectType;
        } else {
            turnData.userOperation.selectSkill[unit.placeNo].skill_id = unit.initSkillId;
        }
        skillUpdate(turnData, turnData.userOperation.selectSkill[unit.placeNo].skill_id, unit.placeNo);
    })
    // OD再計算
    turnData.calcOverDriveGauge = getOverDrive(turnData);
    // 行動反映
    if (turnData.calcOverDriveGauge < 100) {
        turnData.userOperation.kbAction = KB_NEXT.ACTION;
    }
    // OD発動反映
    turnData.triggerOverDrive = turnData.userOperation.triggerOverDrive;
}

// ユーザ操作の比較
export const compareUserOperation = (comp1, comp2) => {
    if (comp1.turnNumber !== comp2.turnNumber) {
        return comp1.turnNumber - comp2.turnNumber;
    }
    if (comp1.finishAction !== comp2.finishAction) {
        return comp1.finishAction - comp2.finishAction;
    }
    if (comp1.endDriveTriggerCount !== comp2.endDriveTriggerCount) {
        return comp1.endDriveTriggerCount - comp2.endDriveTriggerCount;
    }
    if (comp1.overDriveNumber !== comp2.overDriveNumber) {
        return comp1.overDriveNumber - comp2.overDriveNumber;
    }
    if (comp1.additionalCount !== comp2.additionalCount) {
        return comp1.additionalCount - comp2.additionalCount;
    }
    return 0;
}

// ターンの複製。ログ（log）は戦闘開始からの全履歴で長くなるので、要素（文字列）は複製せず配列だけ作り直す
export const cloneTurn = (turn) => {
    const { log, ...rest } = turn;
    const clone = deepClone(rest);
    clone.log = log ? log.slice() : [];
    return clone;
}

// ターンデータ再生成。反映できなかった操作のうち、ユーザーが何か選んでいたものの数を返す（hasUserChoice）
export const recreateTurnData = (turnList, turnData, userOperationList, isLoadMode) => {
    // ユーザ操作リストのチェック
    userOperationList.forEach((item) => {
        item.used = compareUserOperation(item, turnData) <= 0;
    })

    while (compareUserOperation(turnData.userOperation, userOperationList[userOperationList.length - 1]) < 0) {
        // 現ターン処理
        turnData = cloneTurn(turnData);
        if (!isLoadMode || turnList.length > 0) {
            // ロード時の最初ターンは処理しない)
            startAction(turnData);
        }
        startTurn(turnData);
        turnList.push(turnData);
        // ユーザ操作の更新
        updateUserOperation(userOperationList, turnData);
        // ユーザ操作をターンに反映
        reflectUserOperation(turnData, isLoadMode);
    }
    // 反映できなかった操作（前のターンを変えてターンの並びが変わり、合うターンがなくなったもの）のうち、
    // ユーザーが何か選んでいたものの数を返す
    let droppedCount = 0;
    let lastUsed = null;
    userOperationList.forEach((item, index) => {
        if (item.used) {
            lastUsed = item;
        } else if (hasUserChoice(item, userOperationList[index - 1], lastUsed)) {
            droppedCount++;
        }
    });
    return droppedCount;
}

// 選ばなくても初めから入っているスキル（前衛の通常攻撃・指揮行動、後衛の無し・自動追撃）
const DEFAULT_SKILL_IDS = [SKILL_ID.NORMAL_ATTACK, SKILL_ID.COMMAND_ACTION, SKILL_ID.NONE, SKILL_ID.AUTO_PURSUIT];

// ユーザーが何か選んだ操作か（初期値のままの操作は、反映できなくても結果が変わらないので知らせない）。
// 配置（スタイルの変更を含む）は前のターンから引き継ぐので、入れ替えたかは前のターンの操作（prev）と比べる。
// ただし、反映された最後の操作（lastUsed）と同じ配置に戻すだけなら、消えても結果は変わらないので数えない
const hasUserChoice = (operation, prev, lastUsed) => {
    const samePlace = (other) => !!other && operation.placeStyle.every((styleId, i) => styleId === other.placeStyle[i]);
    return !!operation.triggerOverDrive || !!operation.triggerKishin
        || operation.kbAction !== KB_NEXT.ACTION
        || operation.enemyCount != null || operation.field != null
        || !!operation.remark
        || operation.selectSkill.some(skill => skill && (!DEFAULT_SKILL_IDS.includes(skill.skill_id)
            || skill.buffTargetCharaId != null || skill.buffEffectSelectType != null))
        || (!!prev && !samePlace(prev) && !samePlace(lastUsed));
}

// index のターンより後ろのターンを作り直した、新しいターンリストと、反映できなかった操作の数を返す。
// 引数の turnList と、その中のターン・ユーザ操作は書き換えない（reducer から呼ぶため）
export const recreateFollowingTurns = (turnList, index) => {
    // ユーザ操作は再生成の中で書き換わるので、複製を渡す
    const userOperationList = turnList.map(turn => deepClone(turn.userOperation));
    const newTurnList = turnList.slice(0, index + 1);
    const droppedCount = recreateTurnData(newTurnList, turnList[index], userOperationList, false);
    newTurnList.slice(index + 1).forEach(refreshOverDrive);
    return { turnList: newTurnList, droppedCount };
}

export const setUserOperation = (turn) => {
    // 初期値を設定
    turn.userOperation = {
        field: null,
        enemyCount: null,
        selectSkill: turn.unitList.map(function (unit) {
            if (unit.blank) {
                return null;
            }
            setInitSkill(unit)
            return { skill_id: unit.selectSkillId };
        }),
        placeStyle: turn.unitList.map(function (unit) {
            return unit.blank ? 0 : unit.style.styleInfo.style_id;
        }),
        triggerOverDrive: false,
        selectedPlaceNo: -1,
        kbAction: KB_NEXT.ACTION,
        finishAction: turn.finishAction,
        endDriveTriggerCount: turn.endDriveTriggerCount,
        turnNumber: turn.turnNumber,
        additionalCount: turn.additionalCount,
        overDriveNumber: turn.overDriveNumber,
        remark: "",
    }
}
