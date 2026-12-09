
import React, { useState, useCallback, useEffect, useRef } from "react";
import ReactModal from "react-modal";
import * as common from "utils/common";
import * as logicInit from "components/spodSim/logic/init";
import { useStyleList } from "components/StyleListProvider";
import CharaSetting from "components/spodSim/setting/CharaSetting";
import EnemyArea from "components/spodSim/setting/EnemyArea";
import DetailSetting from "components/spodSim/setting/DetailSetting";
import ConstraintsList from "components/spodSim/setting/ConstraintsList";
import ModalExplanation from "components/spodSim/modal/ModalExplanation";
import BattleArea from "./BattleArea";
import { useEventCallback } from "./useEventCallback";
import { refreshOverDrive } from "components/spodSim/logic/overDrive";
import { compareUserOperation, recreateFollowingTurns, recreateTurnData } from "components/spodSim/logic/replay";
import { startTurn } from "components/spodSim/logic/turn";

// ターンを特定する項目
const getTurnKey = (turnData) => ({
    turnNumber: turnData.turnNumber,
    finishAction: turnData.finishAction,
    endDriveTriggerCount: turnData.endDriveTriggerCount,
    overDriveNumber: turnData.overDriveNumber,
    additionalCount: turnData.additionalCount,
});

// リスト更新用のReducer
// state のターンは書き換えない（StrictMode の開発時は reducer が 2 回呼ばれるため）
const reducer = (state, action) => {
    switch (action.type) {
        case "INIT_TURN_LIST":
            return {
                ...state,
                turnList: action.turnList
            };

        case "ADD_TURN_LIST":
            return {
                ...state,
                turnList: [...state.turnList, action.payload]
            };

        case "DEL_TURN_LIST": {
            return {
                ...state,
                turnList: state.turnList.slice(0, action.payload + 1),
            };
        }
        case "UPDATE_TURN": {
            // ターンを差し替える（action.turnData は呼び出し側で複製して変更したもの）。
            // recreate のときは、後ろのターンも作り直す
            const index = action.payload;
            let turnList = [...state.turnList];
            turnList[index] = action.turnData;
            if (action.recreate && index < turnList.length - 1) {
                turnList = recreateFollowingTurns(turnList, index);
            }
            return {
                ...state,
                turnList: turnList
            };
        }
        default:
            return state;
    }
};

const SettingArea = ({ enemyClass, enemySelect, setEnemyClass, setEnemySelect }) => {
    const { styleList, setStyleList, saveStyle, loadMember } = useStyleList();

    const [hideMode, setHideMode] = React.useState(false);
    const [settingUpdate, setSettingUpdate] = React.useState(false);

    const [simProc, dispatch] = React.useReducer(reducer, {
        turnList: [],
        enemyInfo: {},
    });
    let enemyInfo = common.getEnemyInfo(enemyClass, enemySelect);

    // スマホ（768px 以下）では戦闘エリアが設定エリアの下（画面の外）にあるので、戦闘開始後はそこまでスクロールする
    const scrollToBattle = useRef(false);
    useEffect(() => {
        if (!scrollToBattle.current) {
            return;
        }
        scrollToBattle.current = false;
        if (window.matchMedia("(max-width: 768px)").matches) {
            document.getElementById("battle_area")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }, [simProc.turnList]);

    // 戦闘開始前処理
    const startBattle = (update, setUpdate, setConstraintsAbility, setConstraintsPassive) => {
        if (!logicInit.checkStartBattle(styleList)) {
            return;
        }

        /** 戦闘開始処理 */
        // 初期データ作成
        let turnInit = logicInit.getInitBattleData(
            styleList.selectStyleList, enemyInfo, saveStyle, detailSetting, setConstraintsAbility, setConstraintsPassive);
        // 制約事項更新
        setUpdate(update + 1);
        // 初期処理
        startTurn(turnInit);
        refreshOverDrive(turnInit);
        let turnList = [turnInit];
        dispatch({ type: "INIT_TURN_LIST", turnList: turnList });
        setSettingUpdate(true);
        changeActiveTurn(turnInit, true);
        scrollToBattle.current = true;
    };

    // 戦闘開始前処理
    const restartBattle = (update, setUpdate, setConstraintsAbility, setConstraintsPassive) => {
        if (!logicInit.checkStartBattle(styleList)) {
            return;
        }

        /** 戦闘開始処理 */
        // ユーザ操作は再生成の中で書き換わるので、表示中のターンのものは複製して渡す
        const userOperationList = simProc.turnList.map(turn => common.deepClone(turn.userOperation));
        // 初期データ作成
        let turnInit = logicInit.getInitBattleData(
            styleList.selectStyleList, enemyInfo, saveStyle, detailSetting, setConstraintsAbility, setConstraintsPassive);
        // 制約事項更新
        setUpdate(update + 1);
        let turnList = [];
        recreateTurnData(turnList, turnInit, userOperationList, true);
        turnList.forEach(refreshOverDrive);
        // 画面反映
        dispatch({ type: "INIT_TURN_LIST", turnList: turnList });
    };

    const [modalIsOpen, setModalIsOpen] = React.useState(false);
    const openModal = () => setModalIsOpen(true);
    const closeModal = () => setModalIsOpen(false);
    const [update, setUpdate] = useState(0);
    const [constraintsAbility, setConstraintsAbility] = useState([]);
    const [constraintsPassive, setConstraintsPassive] = useState([]);

    // 読込（BattleArea に渡すので参照を変えない）。
    // 読み込めないときはメッセージを出して false を返す。そのときは部隊も戦闘も変えない
    const loadData = useEventCallback((saveData, key, setKey) => {
        // 部隊情報上書き
        const updatedStyleList = [...styleList.selectStyleList];
        for (const [index, unitData] of saveData.unitDataList.entries()) {
            if (unitData) {
                let memberInfo = loadMember(unitData.style_id);
                if (!memberInfo) {
                    alert("保存データのスタイルが見つかりません。削除されたスタイルが含まれている可能性があります。");
                    return false;
                }
                // メンバー情報作成
                memberInfo.limitCount = unitData.limitCount;
                memberInfo.earring = unitData.earring;
                memberInfo.bracelet = unitData.bracelet;
                memberInfo.chain = unitData.chain;
                memberInfo.initSp = unitData.initSp;
                memberInfo.morale = unitData.morale;
                memberInfo.supportStyleId = unitData.supportStyleId;
                memberInfo.exclusionSkillList = unitData.exclusionSkillList || unitData.exclusion_skill_list;
                updatedStyleList[index] = memberInfo;
            } else {
                updatedStyleList[index] = undefined;
            }
        }
        // 戦闘開始と同じ確認（使用できないスタイル、前衛の空き、アドミラルの人数）
        if (!logicInit.checkStartBattle({ selectStyleList: updatedStyleList })) {
            return false;
        }
        // ターンを作り直す。保存データの操作が今のデータと合わないなどで失敗したら、何も変えない
        let turnList = [];
        try {
            const turnInit = logicInit.getInitBattleData(
                updatedStyleList, enemyInfo, saveStyle, detailSetting, setConstraintsAbility, setConstraintsPassive);
            recreateTurnData(turnList, turnInit, saveData.userOperationList, true);
            turnList.forEach(refreshOverDrive);
        } catch (e) {
            console.error(e);
            alert("保存データを読み込めませんでした。");
            return false;
        }
        setStyleList({ ...styleList, selectStyleList: updatedStyleList });
        // 制約事項更新
        setKey(key + 1);
        // 画面反映。戦闘開始と同じく、ターンを選択してスマホでは戦闘エリアへスクロールする（読み込んだ最後のターンを選択）
        dispatch({ type: "INIT_TURN_LIST", turnList: turnList });
        setSettingUpdate(true);
        changeActiveTurn(turnList[turnList.length - 1], true);
        scrollToBattle.current = true;
        return true;
    });

    const [detailSetting, setDetailSetting] = React.useState({
        initField: 0,
        initOverDrive: 0,
        initSpAdd: 0,
        changeElement0: 0,
        changeElement1: 0,
        changeElement2: 0,
        changeElement3: 0,
        changeElement4: 0,
        changeElement5: 0,
        stepTurnOverDrive: 1,
        stepOverDriveGauge: 0,
        stepTurnSp: 1,
        stepSpAllAdd: 0,
        stepSpFrontAdd: 0,
        stepSpBackAdd: 0,
        ordinalTurnOverDrive: 1,
        ordinalOverDriveGauge: 0,
        ordinalTurnSp: 1,
        ordinalSpAllAdd: 0,
        ordinalSpFrontAdd: 0,
        ordinalSpBackAdd: 0,
        overDriveGaugeMultiplier: 100
    });

    // 選択中のターン（ターンを特定する項目）と、その中で選択中のユニットの位置（未選択は -1）。
    // ユニットの選択は画面上の状態なので、ターンのデータには持たない
    const [activeTurn, setActiveTurn] = useState({});

    // 以下の関数は memo した BattleArea / TurnData に渡すので、参照を変えない（setActiveTurn だけを使う）

    // 選択中のターンを変える。別のターンに変わったら、ユニットの選択は解除する。
    // reset のときは、同じターンでも選択を解除する（戦闘開始時）
    const changeActiveTurn = useCallback((turnData, reset = false) => {
        setActiveTurn(prev => {
            if (!reset && prev.turnNumber !== undefined && compareUserOperation(prev, turnData) === 0) {
                return prev;
            }
            return { ...getTurnKey(turnData), selectedPlaceNo: -1 };
        });
    }, []);

    // ユニットを選択する（placeNo が -1 なら解除）。そのターンも選択中にする
    const selectUnit = useCallback((turnData, placeNo) => {
        setActiveTurn({ ...getTurnKey(turnData), selectedPlaceNo: placeNo });
    }, []);

    // ターンの変更（OD 発動など）でターンを特定する項目が変わったとき、選択中ならそのまま新しいターンを選択中にする
    const retargetActiveTurn = useCallback((oldTurn, newTurn) => {
        if (compareUserOperation(oldTurn, newTurn) === 0) {
            return;
        }
        setActiveTurn(prev => {
            if (prev.turnNumber === undefined || compareUserOperation(prev, oldTurn) !== 0) {
                return prev;
            }
            return { ...getTurnKey(newTurn), selectedPlaceNo: prev.selectedPlaceNo };
        });
    }, []);

    return (
        <>
            {
                hideMode ?
                    null
                    :
                    <div className="setting_area">
                        <div className="unit_setting_area">
                            <input className="w-20" defaultValue="注意事項" type="button"
                                onClick={openModal} />
                            <CharaSetting setSettingUpdate={setSettingUpdate} />
                        </div>
                        <div>
                            <EnemyArea enemyInfo={enemyInfo} enemyClass={enemyClass}
                                enemySelect={enemySelect} setEnemyClass={setEnemyClass} setEnemySelect={setEnemySelect}
                                detailSetting={detailSetting} />
                            <DetailSetting detailSetting={detailSetting} setDetailSetting={setDetailSetting} />
                        </div>
                        <div className="flex justify-center mt-2 text-sm">
                            <input className="battle_start" defaultValue="戦闘開始" type="button" onClick={e =>
                                startBattle(update, setUpdate, setConstraintsAbility, setConstraintsPassive)} />
                            {settingUpdate &&
                                <input className="battle_setting ml-4" defaultValue="設定のみ反映" type="button" onClick={e =>
                                    restartBattle(update, setUpdate, setConstraintsAbility, setConstraintsPassive)} />
                            }
                        </div>
                        <div>
                            <ConstraintsList constraintsAbility={constraintsAbility} constraintsPassive={constraintsPassive} />
                        </div>
                        <div>
                            <ReactModal
                                isOpen={modalIsOpen}
                                onRequestClose={closeModal}
                                className={"modal-content modal-wide " + (modalIsOpen ? "modal-content-open" : "")}
                                overlayClassName={"modal-overlay " + (modalIsOpen ? "modal-overlay-open" : "")}
                            >
                                <ModalExplanation />
                            </ReactModal>
                        </div>
                    </div>
            }
            <BattleArea hideMode={hideMode} setHideMode={setHideMode} turnList={simProc.turnList} dispatch={dispatch} loadData={loadData} update={update} setUpdate={setUpdate}
                activeTurn={activeTurn} changeActiveTurn={changeActiveTurn} selectUnit={selectUnit} retargetActiveTurn={retargetActiveTurn} />
        </>
    )
};

export default SettingArea;