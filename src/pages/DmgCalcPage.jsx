import React, { useEffect } from 'react';
import ReactModal from 'react-modal';
import StyleListProvider from 'components/StyleListProvider';
import DamageCalculation from 'components/dmgCalc/DamageCalculation';
import HeaderNav from 'components/HeaderNav';
import 'assets/styles/damage.css';
import { HeadProvider, Title, Meta } from 'react-head';
import AdLayout from 'components/AdLayout';

const DmgCalcPage = () => {

  useEffect(() => {
    ReactModal.setAppElement("#root");
    // 保存済みの自由入力敵は DamageCalculation の初期化時に読み込む
  }, []);

  return (
    <>
      <HeadProvider>
        <div>
          <Title>ダメージ計算ツール</Title>
          <Meta name="description" content="ダメージ計算ツール" />
        </div>
      </HeadProvider>
      <HeaderNav />
      <AdLayout>
        <StyleListProvider>
          <DamageCalculation />
        </StyleListProvider>
      </AdLayout>
    </>
  );
};

export default DmgCalcPage;