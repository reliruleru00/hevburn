import React, { useState } from 'react';
import SettingArea from './SettingArea';
import { getEnemyInfo } from "utils/common";

// 前に選んだ敵。マスタにない敵（廃止したコンテンツなど）なら、ダメージ計算機と同じく異時層の 1 体目にする
const getInitialEnemy = () => {
    const enemyClass = Number(localStorage.getItem("enemy_class")) || 1;
    const enemySelect = Number(localStorage.getItem("enemy_select")) || 1;
    if (getEnemyInfo(enemyClass, enemySelect)) {
        return { enemyClass, enemySelect };
    }
    localStorage.setItem("enemy_class", "1");
    localStorage.setItem("enemy_select", "1");
    return { enemyClass: 1, enemySelect: 1 };
};

const SpOdSimulation = () => {
    // 敵選択
    const [initialEnemy] = useState(getInitialEnemy);
    const [enemyClass, setEnemyClass] = useState(initialEnemy.enemyClass);
    const [enemySelect, setEnemySelect] = useState(initialEnemy.enemySelect);

    return (
        <div className="sim_frame pt-3">
            <SettingArea enemyClass={enemyClass}
                enemySelect={enemySelect} setEnemyClass={setEnemyClass} setEnemySelect={setEnemySelect} />
        </div>
    );
}
export default SpOdSimulation;
