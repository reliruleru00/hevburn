import React, { createContext, useState, useEffect, useContext, useRef, useCallback, useMemo } from "react";
import { getStyleData, styleIdToTactics } from "utils/common";

const statusKbn = ["", "str", "dex", "con", "mnd", "int", "luk"];
const defaultSelectStyleList = Array(6).fill(undefined);

const StyleListContext = createContext({
  selectTroops: 0,
  styleList: defaultSelectStyleList,
  loadTroops: () => { },
  loadSubTroops: () => { },
  setMember: () => { },
  removeMember: () => { },
  setStyle: () => { },
  setLastUpdatedIndex: () => { },
});

const initialMember = {
  styleInfo: null,
  str: 600,
  dex: 600,
  con: 600,
  mnd: 600,
  int: 600,
  luk: 600,
  jewelLv: 5,
  limitCount: 2,
  earring: 0,
  bracelet: 1,
  chain: 3,
  initSp: 1,
  exclusionSkillList: [],
  supportStyleId: undefined,
};

// ----------------- 保存/読み込み処理 -----------------
const saveStyle = (memberInfo, skill = true) => {
  if (!memberInfo || !memberInfo.styleInfo) return;

  const { style_id } = memberInfo.styleInfo;
  const saveItem = [
    memberInfo.styleInfo.rarity,
    memberInfo.str,
    memberInfo.dex,
    memberInfo.con,
    memberInfo.mnd,
    memberInfo.int,
    memberInfo.luk,
    memberInfo.limitCount,
    memberInfo.jewelLv,
    memberInfo.earring,
    memberInfo.bracelet,
    memberInfo.chain,
    memberInfo.initSp,
    memberInfo.supportStyleId,
  ].join(",");

  localStorage.setItem(`style_${style_id}`, saveItem);
  if (skill) {
    saveExclusionSkill(memberInfo);
  }
};

const loadStyle = (styleId) => {
  const styleInfo = getStyleData(styleId);
  if (!styleInfo) return null;

  const memberInfo = { ...initialMember, styleInfo };
  const saveItem = localStorage.getItem(`style_${styleId}`);
  if (saveItem) {
    const items = saveItem.split(",");
    statusKbn.forEach((key, i) => {
      if (i === 0) return;
      memberInfo[key] = Number(items[i]);
    });
    memberInfo.limitCount = Number(items[7]);
    memberInfo.jewelLv = Number(items[8]);
    memberInfo.earring = Number(items[9]) || 0;
    memberInfo.bracelet = Number(items[10]) || 0;
    memberInfo.chain = Number(items[11]) || 0;
    memberInfo.initSp = Number(items[12]) || 1;
    if (items.length > 13) {
      const styleId = Number(items[13]);
      memberInfo.supportStyleId = styleId;
    }
  }

  if (styleInfo.rarity === 2) memberInfo.limitCount = 10;
  else if (styleInfo.rarity === 3) memberInfo.limitCount = 20;

  return memberInfo;
};

const saveExclusionSkill = (memberInfo) => {
  const styleId = memberInfo.styleInfo.style_id;
  localStorage.setItem(`exclusion_${styleId}`, memberInfo.exclusionSkillList.join(","));
};

const loadExclusionSkill = (memberInfo) => {
  const styleId = memberInfo.styleInfo.style_id;
  const data = localStorage.getItem(`exclusion_${styleId}`);
  memberInfo.exclusionSkillList = data ? data.split(",").map(Number) : [];
};

// ----------------- メンバー処理 -----------------
const loadTroopsList = (troopsNo, setTactics) => {
  const selectStyleList = Array(6).fill(undefined);
  let tactics = 0;
  for (let i = 0; i < 6; i++) {
    const styleId = Number(localStorage.getItem(`troops_${troopsNo}_${i}`));
    if (!isNaN(styleId) && styleId !== 0) {
      setStyleMember(selectStyleList, troopsNo, i, styleId);
      tactics = Math.max(tactics, styleIdToTactics(styleId));
    }
  }
  if (setTactics) {
    setTactics(tactics);
  }
  return selectStyleList;
};

const setStyleMember = (list, troops, index, styleId) => {
  const memberInfo = loadStyle(styleId);
  memberInfo.support = loadStyle(memberInfo.supportStyleId);
  if (!memberInfo) return;
  const styleInfo = memberInfo.styleInfo;

  for (let i = 0; i < list.length; i++) {
    if (i !== index && list[i]?.styleInfo.chara_id === styleInfo.chara_id) {
      list[i] = list[index];
      localStorage.setItem(`troops_${troops}_${i}`, list[i]?.styleInfo?.style_id ?? null);
    }
  }

  loadExclusionSkill(memberInfo);
  list[index] = memberInfo;
};

const removeStyleMember = (list, index) => {
  list[index] = undefined;
};

// ----------------- Provider Component -----------------
const StyleListProvider = ({ children }) => {
  // 初期値は初回描画時のみ作る（localStorage の読み込みとスタイル検索を毎回走らせない）
  const [styleList, setStyleList] = useState(() => {
    const selectTroops = Number(localStorage.getItem("select_troops") || 0);
    return {
      selectStyleList: loadTroopsList(selectTroops),
      selectTroops,
      subStyleList: Array(6).fill(undefined),
      troopsName: localStorage.getItem(`troops_${selectTroops}_name`),
      subTroops: "-1",
    };
  });

  // 保存予約されたスロット番号。styleList の更新が確定したあとに保存する。
  // state にすると保存のためだけに再描画が 1 回増えるため ref で持つ。
  const pendingSaveIndexesRef = useRef(new Set());

  useEffect(() => {
    const pending = pendingSaveIndexesRef.current;
    if (pending.size === 0) return;
    pending.forEach((index) => saveStyle(styleList.selectStyleList[index]));
    pending.clear();
  }, [styleList]);

  // 指定スロットを、次の styleList 更新の確定後に保存する
  const setLastUpdatedIndex = useCallback((index) => {
    if (index === null || index === undefined) return;
    pendingSaveIndexesRef.current.add(index);
  }, []);

  const loadTroops = useCallback((troops, setTactics) => {
    const updatedList = loadTroopsList(troops, setTactics);
    setStyleList((prev) => ({
      ...prev,
      selectStyleList: updatedList,
      selectTroops: troops,
      subStyleList: Array(6).fill(undefined),
      troopsName: localStorage.getItem(`troops_${troops}_name`),
      subTroops: "-1",
    }));
  }, []);

  const loadSubTroops = useCallback((subTroops) => {
    const updatedList = loadTroopsList(subTroops);
    setStyleList((prev) => ({ ...prev, subStyleList: updatedList, subTroops }));
  }, []);

  // setStyleMember は localStorage に書き込むため、更新関数の中では呼ばずに閉包の styleList を使う
  const setMember = useCallback((index, style_id) => {
    const updatedList = [...styleList.selectStyleList];
    setStyleMember(updatedList, styleList.selectTroops, index, style_id);
    setStyleList({ ...styleList, selectStyleList: updatedList });
  }, [styleList]);

  const removeMember = useCallback((index) => {
    setStyleList((prev) => {
      const updatedList = [...prev.selectStyleList];
      removeStyleMember(updatedList, index);
      return { ...prev, selectStyleList: updatedList };
    });
  }, []);

  const setStyle = useCallback((style, index) => {
    setStyleList((prev) => {
      const updatedList = [...prev.selectStyleList];
      updatedList[index] = style;
      return { ...prev, selectStyleList: updatedList };
    });
  }, []);

  const value = useMemo(() => ({
    styleList,
    setStyleList,
    loadTroops,
    loadSubTroops,
    setMember,
    removeMember,
    loadMember: loadStyle,
    saveStyle,
    loadStyle,
    setStyle,
    setLastUpdatedIndex,
  }), [styleList, loadTroops, loadSubTroops, setMember, removeMember, setStyle, setLastUpdatedIndex]);

  return (
    <StyleListContext.Provider value={value}>
      {children}
    </StyleListContext.Provider>
  );
};

export default StyleListProvider;

// ----------------- カスタムフック -----------------
export const useStyleList = () => useContext(StyleListContext);
