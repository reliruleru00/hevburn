import React, { useState, useRef } from "react";
import ReactModal from "react-modal";
import { RANGE, CONDITIONS } from "utils/const";
import { KB_NEXT, FIELD_LIST } from "components/spodSim/const";
import { getEffectList, getSkillData } from "utils/common";
import * as logicOverDrive from "components/spodSim/logic/overDrive";
import UnitComponent from "./UnitComponent";
import ModalTargetSelection from "components/spodSim/modal/ModalTargetSelection";
import ModalEffectSelection from "components/spodSim/modal/ModalEffectSelection";
import ModalTriggerOverDrive from "components/spodSim/modal/ModalTriggerOverDrive";
import BuffDetailListComponent from "components/spodSim/modal/ModalBuffDetailList";
import ModalUnitConfig from "components/spodSim/modal/ModalUnitConfig";
import BuffIconComponent from "./BuffIconComponent";
import OverDriveGauge from "./OverDriveGauge";
import TranscendGauge from "./TranscendGauge";
import * as constants from "utils/const";
import { useEventCallback } from "components/spodSim/useEventCallback";
import enemyIcon from 'assets/img/BtnEventBattleActive.webp';
import { startAction } from "components/spodSim/logic/action";
import { getUnitData } from "components/spodSim/logic/check";
import { getSpCost } from "components/spodSim/logic/cost";
import { refreshOverDrive, removeOverDrive, startOverDrive } from "components/spodSim/logic/overDrive";
import { changeStyleInfo, cloneTurn, skillUpdate } from "components/spodSim/logic/replay";
import { getTurnNumber, setInitSkill } from "components/spodSim/logic/turn";

// スキル選択で対象・効果の選択が必要なときに開くモーダル
const SELECT_RANGE = [RANGE.ALLY_UNIT, RANGE.SELF_AND_UNIT, RANGE.OTHER_UNIT];

// スキルを変更する（newTurn は複製したターン。これを書き換える）。
// 対象・効果の選択が必要なら、開くモーダルを返す
const applySkillChange = (newTurn, skillId, placeNo) => {
    const selectSkill = newTurn.userOperation.selectSkill[placeNo];
    selectSkill.skill_id = skillId;
    skillUpdate(newTurn, skillId, placeNo);
    const unit = newTurn.unitList.filter(unit => unit.placeNo === placeNo)[0];

    let modal = null;
    const buffList = getEffectList(skillId);
    if (buffList.some(buff => SELECT_RANGE.includes(buff.range_area))) {
        modal = { type: "target" };
    } else {
        unit.buffTargetCharaId = null;
    }

    let effectType = 0;
    let skillInfo = getSkillData(skillId);
    const conditionsList = buffList.map(buff => buff.conditions).filter(condition => condition !== null);
    if (conditionsList.includes(CONDITIONS.DESTRUCTION_OVER_200) || skillInfo.conditions === CONDITIONS.DESTRUCTION_OVER_200) {
        effectType = 2;
    }
    if (conditionsList.includes(CONDITIONS.BREAK)) {
        effectType = 3;
    }
    if (conditionsList.includes(CONDITIONS.PERCENTAGE_30)) {
        effectType = 4;
    }
    if (conditionsList.includes(CONDITIONS.HAS_SHADOW) || skillInfo.conditions === CONDITIONS.HAS_SHADOW) {
        effectType = 5;
    }
    if (conditionsList.includes(CONDITIONS.DOWN_TURN) || skillInfo.conditions === CONDITIONS.DOWN_TURN) {
        effectType = 6;
    }
    if (conditionsList.includes(CONDITIONS.BUFF_DISPEL) || skillInfo.conditions === CONDITIONS.BUFF_DISPEL) {
        effectType = 7;
    }
    if (conditionsList.includes(CONDITIONS.DP_OVER_100) || skillInfo.conditions === CONDITIONS.DP_OVER_100) {
        effectType = 8;
    }
    if (conditionsList.includes(CONDITIONS.SUPER_DOWN) || skillInfo.conditions === CONDITIONS.SUPER_DOWN) {
        effectType = 9;
    }
    if (conditionsList.includes(CONDITIONS.MOTIVATION) || skillInfo.conditions === CONDITIONS.MOTIVATION) {
        effectType = 10;
    }
    if (conditionsList.includes(CONDITIONS.INVINCIBLE) || skillInfo.conditions === CONDITIONS.INVINCIBLE) {
        effectType = 11;
    }
    if (conditionsList.includes(CONDITIONS.RANDOM_MEAL) || skillInfo.conditions === CONDITIONS.RANDOM_MEAL) {
        effectType = 12;
    }

    if (effectType !== 0) {
        // 対象と効果の両方が必要なスキルは、効果の選択を優先する（従来どおり）
        modal = { type: "effect", effectType };
    } else {
        unit.buffEffectSelectType = null;
    }

    selectSkill.buffTargetCharaId = unit.buffTargetCharaId;
    selectSkill.buffEffectSelectType = unit.buffEffectSelectType;
    return modal;
}

// 前衛後衛ユニット交換
const exchangeUnit = (old_front, old_back, selectSkill) => {
    setInitSkill(old_back);
    setInitSkill(old_front);
    selectSkill[old_front.placeNo] = { skill_id: old_front.selectSkillId };
    selectSkill[old_back.placeNo] = { skill_id: old_back.selectSkillId };
}

// memo は props をすべて比較する。handlers は BattleArea で参照を固定しているので、
// ターンの変更・選択の変更・表示モードの変更があったターンだけが描画し直される
const TurnData = React.memo(({ turn, index, isLastTurn, isActiveTurn, selectedPlaceNo, hideMode, isCapturing, handlers }) => {
    // ターンの変更は、props の turn を複製（editTurn）して書き換え、commitTurn で確定する。
    // props の turn（state のターン）とその中のオブジェクトは直接書き換えない（ほかのターンと共有していることがある）
    const editTurn = () => cloneTurn(turn);

    // この操作で確定したターン。操作のクリックはこのあとターン全体の onClick（選択中にする）に届くので、
    // そこでは確定後のターンを使う（OD 発動などでターンを特定する項目が変わるため）。同じイベントの間だけ保持する
    const committedTurn = useRef(null);

    // ターンを確定する。recreate のときは後ろのターンも作り直す
    const commitTurn = (newTurn, recreate) => {
        committedTurn.current = newTurn;
        queueMicrotask(() => { committedTurn.current = null; });
        handlers.retargetActiveTurn(turn, newTurn);
        const userOperation = newTurn.userOperation;
        newTurn.initAddOverDriveGauge = logicOverDrive.calcInitOverDriveGauge(userOperation);
        // OD再計算
        refreshOverDrive(newTurn);
        if ([KB_NEXT.ACTION_OD_1, KB_NEXT.ACTION_OD_2, KB_NEXT.ACTION_OD_3].includes(userOperation.kbAction)) {
            if (newTurn.calcOverDriveGauge < 100) {
                userOperation.kbAction = KB_NEXT.ACTION;
            } else if (newTurn.calcOverDriveGauge < 200) {
                if ([KB_NEXT.ACTION_OD_2, KB_NEXT.ACTION_OD_3].includes(userOperation.kbAction)) {
                    userOperation.kbAction = KB_NEXT.ACTION_OD_1;
                }
            } else if (newTurn.calcOverDriveGauge < 300) {
                if ([KB_NEXT.ACTION_OD_3].includes(userOperation.kbAction)) {
                    userOperation.kbAction = KB_NEXT.ACTION_OD_2;
                }
            }
        }
        handlers.updateTurn(index, newTurn, recreate);
    }

    // 敵の数変更
    const changeEnemyCount = (e) => {
        const newTurn = editTurn();
        newTurn.userOperation.enemyCount = Number(e.target.value);
        newTurn.enemyCount = Number(e.target.value);
        commitTurn(newTurn, true);
    }

    // フィールド変更
    const changeField = (e) => {
        const newTurn = editTurn();
        newTurn.userOperation.field = Number(e.target.value);
        newTurn.field = Number(e.target.value);
        commitTurn(newTurn, true);
    }

    // 行動選択変更
    const changeAction = (e) => {
        const newTurn = editTurn();
        newTurn.userOperation.kbAction = Number(e.target.value);
        commitTurn(newTurn, true);
    }

    // 対象・効果を選ぶモーダルを開く
    const openSkillModal = (modal, placeNo) => {
        if (modal) {
            openModal(modal.type, placeNo, modal.effectType);
        }
    }

    // スキル変更（memo したスキル選択欄に渡すので、参照を変えない）
    const changeSkill = useEventCallback((skillId, placeNo) => {
        const newTurn = editTurn();
        const modal = applySkillChange(newTurn, skillId, placeNo);
        commitTurn(newTurn, true);
        openSkillModal(modal, placeNo);
    });

    // OD発動/解除
    function triggerOverDrive(checked, overDriveLevel) {
        const newTurn = editTurn();
        const userOperation = newTurn.userOperation;
        if (checked) {
            startOverDrive(newTurn, overDriveLevel);
            userOperation.kbAction = KB_NEXT.ACTION;
            userOperation.overDriveLevel = overDriveLevel;
        } else {
            removeOverDrive(newTurn);
        }
        userOperation.triggerOverDrive = checked;
        commitTurn(newTurn, true);
    }

    // ユニット選択/入れ替え
    const changeSelectUnit = ((e, placeNo) => {
        if (e.target.tagName === 'SELECT' || e.target.classList.contains("style_change")) {
            e.stopPropagation();
            return;
        }
        let unit = getUnitData(turn, placeNo);
        if (unit.blank) {
            return;
        }
        // 追加ターンの制約
        if (turn.additionalTurn) {
            if (2 < placeNo) {
                return;
            }
            if (!unit.additionalTurn) {
                return;
            }
        }
        const oldPlaceNo = selectedPlaceNo;
        if (oldPlaceNo === -1) {
            // 選択
            handlers.selectUnit(turn, placeNo);
            return;
        }
        if (oldPlaceNo === placeNo) {
            // 選択解除
            handlers.selectUnit(turn, -1);
            return;
        }
        // 入れ替え
        const newTurn = editTurn();
        const userOperation = newTurn.userOperation;
        let selectSkill = userOperation.selectSkill;
        let placeStyle = userOperation.placeStyle;
        let newUnit = getUnitData(newTurn, placeNo);
        let oldUnit = getUnitData(newTurn, oldPlaceNo);
        if (newUnit && oldUnit) {
            newUnit.placeNo = oldPlaceNo;
            oldUnit.placeNo = placeNo;
        }
        if (placeNo <= 2 && 3 <= oldPlaceNo) {
            // 前衛と後衛の交換
            exchangeUnit(newUnit, oldUnit, selectSkill);
        } else if (3 <= placeNo && oldPlaceNo <= 2) {
            // 後衛と前衛の交換
            exchangeUnit(oldUnit, newUnit, selectSkill);
        } else {
            // 前衛同士/後衛同士
            const tmp_skill = selectSkill[placeNo];
            selectSkill[placeNo] = selectSkill[oldPlaceNo]
            selectSkill[oldPlaceNo] = tmp_skill;
        }

        const tmp_style = placeStyle[placeNo];
        placeStyle[placeNo] = placeStyle[oldPlaceNo]
        placeStyle[oldPlaceNo] = tmp_style;
        handlers.selectUnit(turn, -1);
        commitTurn(newTurn, true);
    })

    // 備考編集
    // 備考は計算に影響しないので、ターン全体は複製せず、OD の再計算もしない
    // （state のターンは書き換えないので、変わらない部分は前のターンと共有してよい）
    const changeRemark = ((e) => {
        const newTurn = { ...turn, userOperation: { ...turn.userOperation, remark: e.target.value } };
        handlers.updateTurn(index, newTurn, false);
    })

    // スタイル変更
    const changeUnitStyle = (placeNo, styleId) => {
        const newTurn = editTurn();
        const userOperation = newTurn.userOperation;
        userOperation.placeStyle[placeNo] = styleId;
        let unit = newTurn.unitList.filter(unit => unit.placeNo === placeNo)[0];
        changeStyleInfo(unit, styleId);
        userOperation.selectSkill[placeNo].skill_id = unit.initSkillId;
        skillUpdate(newTurn, unit.initSkillId, placeNo);
        commitTurn(newTurn, true);
    }

    // 鬼神化の発動/解除（初期ODゲージと、選択中のスキルの消費SPが変わる）
    const changeKishin = (placeNo, value) => {
        const newTurn = editTurn();
        const unit = getUnitData(newTurn, placeNo);
        // 鬼神発動
        unit.kishinTurn = value ? 3 : null;
        newTurn.userOperation.triggerKishin = value;
        newTurn.initAddOverDriveGauge = logicOverDrive.calcInitOverDriveGauge(newTurn.userOperation);
        const modal = applySkillChange(newTurn, unit.selectSkillId, placeNo);
        commitTurn(newTurn, true);
        openSkillModal(modal, placeNo);
    }

    // 次ターン
    function clickNextTurn(e) {
        let turnData = cloneTurn(turn);
        startAction(turnData);
        // ターン開始処理
        handlers.proceedTurn(turnData);
        e.stopPropagation();
    };

    const [modalSetting, setModalSetting] = useState({
        isOpen: false,
        modalIndex: -1,
        modalType: null,
        effect_type: 0
    });

    const handleSelectTarget = (chara_id) => {
        const newTurn = editTurn();
        const unit = newTurn.unitList.filter(unit => unit.placeNo === modalSetting.modalIndex)[0];
        unit.buffTargetCharaId = chara_id;
        newTurn.userOperation.selectSkill[modalSetting.modalIndex].buffTargetCharaId = chara_id;
        commitTurn(newTurn, true);
    };

    const handleSelectEffect = (effect_type) => {
        const newTurn = editTurn();
        const unit = newTurn.unitList.filter(unit => unit.placeNo === modalSetting.modalIndex)[0];
        unit.buffEffectSelectType = effect_type;
        newTurn.userOperation.selectSkill[modalSetting.modalIndex].buffEffectSelectType = effect_type;
        let skillInfo = getSkillData(unit.selectSkillId);

        const selectionConditions = [CONDITIONS.DESTRUCTION_OVER_200, CONDITIONS.HAS_SHADOW,
        CONDITIONS.DOWN_TURN, CONDITIONS.DP_OVER_100, CONDITIONS.SUPER_DOWN, CONDITIONS.MOTIVATION, CONDITIONS.INVINCIBLE];
        if (selectionConditions.includes(skillInfo.conditions)) {
            if (unit.buffEffectSelectType >= 1) {
                let spCost = getSpCost(newTurn, skillInfo, unit)
                unit.spCost = spCost;
            }
        }
        commitTurn(newTurn, true);
    };

    const clickBuffIcon = (buffList) => {
        openModal("buff", 0, buffList);
    };

    const handleOverDrive = (checked) => {
        if (checked) {
            const overDriveGauge = logicOverDrive.getInitOverDriveGauge(turn);
            if (Math.floor(overDriveGauge / 100) >= 2) {
                openModal("overdrive");
            } else {
                triggerOverDrive(checked, 1);
            }
        } else {
            triggerOverDrive(checked);
        }
    };

    const clickUnitConfig = (placeNo) => {
        openModal("unitConfig", placeNo);
    }

    const updateUnitData = (placeNo, newData) => {
        const newTurn = editTurn();
        let unit = newTurn.unitList.filter(unit => unit.placeNo === placeNo)[0];
        Object.assign(unit, newData);
        // 選択中のスキルの消費量を計算し直す（トークン全消費の tokenCost と spCost は、スキル選択時の値を保持しているため）
        skillUpdate(newTurn, unit.selectSkillId, placeNo);
        commitTurn(newTurn, true);
    }

    const openModal = (type, index, effect_type) => setModalSetting({ isOpen: true, modalIndex: index, modalType: type, effect_type: effect_type });
    const closeModal = () => setModalSetting({ isOpen: false });

    const turnClass = "turn_area" + (turn.additionalTurn ? " additional_turn" : turn.overDriveMaxTurn > 0 ? " overdrive_turn" : "");
    // 選択中のターンの目印。「画像として保存」の画像には入れない
    const activeTurnClass = isActiveTurn && !isCapturing ? " active_turn" : "";

    const initOverDriveGauge = logicOverDrive.getInitOverDriveGauge(turn);

    // 引数をまとめる
    const args = {
        changeUnitStyle, changeSkill, changeSelectUnit, clickBuffIcon, clickUnitConfig, changeKishin,
        isActiveTurn, hideMode, isCapturing,
    }
    return (
        <div className={turnClass + activeTurnClass} onClick={() => handlers.changeActiveTurn(committedTurn.current || turn)}>
            <div className="turn_header_area">
                <div className="turn_header_top">
                    <div>
                        <div className="turn_number">{getTurnNumber(turn)}</div>
                        <div className="left flex">
                            <img className="enemy_icon" src={enemyIcon} alt="敵の数" />
                            <div className="text-xs">
                                <select className="enemy_count" aria-label="敵の数" value={turn.enemyCount} onChange={(e) => changeEnemyCount(e)}>
                                    {[1, 2, 3].filter(value => value === turn.enemyCount || !isCapturing)
                                        .map(enemyCount => <option value={enemyCount} key={`enemy_count${enemyCount}`}>{`${enemyCount}体`}</option>)}
                                </select>
                                <span className="ml-1">フィールド</span>
                                <select className="enemy_count" aria-label="フィールド" value={turn.field} onChange={(e) => changeField(e)}>
                                    {Object.keys(FIELD_LIST)
                                        .filter(value => Number(value) === turn.field || !isCapturing)
                                        .map(field => <option value={field} key={`field${field}`}>{FIELD_LIST[field]}</option>)}
                                </select>
                                {turn.camp !== 0 ? <span className="ml-1">{constants.CAMP[turn.camp]}</span> : null}
                            </div>
                        </div>
                    </div>
                    <OverDriveGauge turn={turn} />
                </div>
                <div className="turn_header_top">
                    <BuffIconComponent buffList={turn.enemyDebuffList} loopLimit={7} loopStep={2} placeNo={7} clickBuffIcon={clickBuffIcon} />
                    <TranscendGauge turn={turn} />
                </div>
            </div>
            <div className="party_member">
                <div className="flex front_area">
                    {[0, 1, 2].map(placeNo =>
                        <UnitComponent turn={turn} key={`unit${placeNo}`} placeNo={placeNo} selectedPlaceNo={selectedPlaceNo} args={args} />
                    )}
                </div>
                <div className="flex back_area">
                    {[3, 4, 5].map(placeNo =>
                        <UnitComponent turn={turn} key={`unit${placeNo}`} placeNo={placeNo} selectedPlaceNo={selectedPlaceNo} args={args} />
                    )}
                    <div>
                        <select className="action_select" value={turn.userOperation.kbAction} onChange={(e) => changeAction(e)}>
                            {turn.userOperation.kbAction === KB_NEXT.ACTION || !isCapturing ?
                                <option value={KB_NEXT.ACTION}>行動開始</option> : null}
                            {turn.userOperation.kbAction === KB_NEXT.ACTION_OD_1 ||
                                (turn.calcOverDriveGauge >= 100 && turn.overDriveMaxTurn === 0) ?
                                <option value={KB_NEXT.ACTION_OD_1}>行動開始+OD1</option> : null}
                            {turn.userOperation.kbAction === KB_NEXT.ACTION_OD_2 ||
                                (turn.calcOverDriveGauge >= 200 && turn.overDriveMaxTurn === 0) ?
                                <option value={KB_NEXT.ACTION_OD_2}>行動開始+OD2</option> : null}
                            {turn.userOperation.kbAction === KB_NEXT.ACTION_OD_3 ||
                                (turn.calcOverDriveGauge >= 300 && turn.overDriveMaxTurn === 0) ?
                                <option value={KB_NEXT.ACTION_OD_3}>行動開始+OD3</option> : null}
                            {turn.userOperation.kbAction === KB_NEXT.ACTION_OD_4 ||
                                (turn.calcOverDriveGauge >= 400 && turn.maxOverDriveGauge >= 400 && turn.overDriveMaxTurn === 0) ?
                                <option value={KB_NEXT.ACTION_OD_4}>行動開始+OD4</option> : null}
                            {turn.userOperation.kbAction === KB_NEXT.ACTION_OD_5 ||
                                (turn.calcOverDriveGauge >= 500 && turn.maxOverDriveGauge >= 500 && turn.overDriveMaxTurn === 0) ?
                                <option value={KB_NEXT.ACTION_OD_5}>行動開始+OD5</option> : null}
                        </select>
                        <div
                            className="flex"
                            style={{
                                justifyContent: "flex-end",
                            }}>
                            {initOverDriveGauge >= 100 && !turn.additionalTurn && (turn.overDriveNumber === 0 || turn.triggerOverDrive) ?
                                <input type="checkbox" className="trigger_over_drive" checked={turn.triggerOverDrive} onChange={(e) => handleOverDrive(e.target.checked)} />
                                : null}
                            {isLastTurn ?
                                <input className="turn_button next_turn" defaultValue="次ターン" type="button" onClick={(e) => clickNextTurn(e)} />
                                :
                                <input className="turn_button return_turn" defaultValue="戻す" type="button" onClick={() => handlers.returnTurn(turn.seqTurn)} />
                            }
                        </div>
                    </div>
                </div>
            </div>
            <div className="remark_area">
                <textarea className="remark_text" aria-label="備考" placeholder={isCapturing ? undefined : "備考"}
                    onChange={(e) => changeRemark(e)} value={turn.userOperation.remark} />
            </div>
            <div>
                <ReactModal
                    isOpen={modalSetting.isOpen}
                    onRequestClose={closeModal}
                    className={"modal-content " + (modalSetting.isOpen ? "modal-content-open" : "")}
                    overlayClassName={"modal-overlay " + (modalSetting.isOpen ? "modal-overlay-open" : "")}
                >
                    {
                        modalSetting.modalType === "target" ?
                            <ModalTargetSelection closeModal={closeModal} onSelect={handleSelectTarget} unitList={turn.unitList} />
                            : modalSetting.modalType === "effect" ?
                                <ModalEffectSelection closeModal={closeModal} onSelect={handleSelectEffect} effectType={modalSetting.effect_type} />
                                : modalSetting.modalType === "buff" ?
                                    <BuffDetailListComponent buffList={modalSetting.effect_type} />
                                    : modalSetting.modalType === "overdrive" ?
                                        <ModalTriggerOverDrive triggerOverDrive={triggerOverDrive} closeModal={closeModal}
                                            overDriveLevel={Math.floor(initOverDriveGauge / 100)} maxOverDriveGauge={turn.maxOverDriveGauge} />
                                        : modalSetting.modalType === "unitConfig" &&
                                        <ModalUnitConfig turn={turn} placeNo={modalSetting.modalIndex} closeModal={closeModal} updateUnitData={updateUnitData} />
                    }
                </ReactModal>
            </div>
        </div>
    )
});

export default TurnData
