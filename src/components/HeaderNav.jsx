import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import titleLogo from '../assets/img/title_log.png';

const linkList = [
  { url: '/damage', title: 'ダメージ計算ツール' },
  { url: '/simulator', title: 'SP/ODシミュレータ' },
  { url: '/checker', title: 'スタイル所持率チェッカー' },
  { url: '/artslist', title: 'アーツデッキ画像生成' },
  { url: '/management', title: 'キャラ管理ツール' },
];

const HeaderNav = () => {
  const [isOpen, setIsOpen] = useState(false);

  const toggleNav = () => {
    setIsOpen(!isOpen);
  };

  return (
    <div className="header">
      <div className="hamburger">
        <Link to="/">
          <img className="logo" src={titleLogo} alt="ヘブバン便利ツール" />
        </Link>

        {/* 画面が狭いときのメニューの開閉ボタン。開いている間は × の形になる */}
        <button type="button" className={`btn-gNav ${isOpen ? 'open' : ''}`} onClick={toggleNav}
          aria-label="メニュー" aria-expanded={isOpen} aria-controls="global_nav">
          <span></span>
          <span></span>
          <span></span>
        </button>

        <nav id="global_nav" className={`gNav ${isOpen ? 'open' : ''}`}>
          <ul className="gNav-menu">
            {linkList.map((link, idx) => (
              <li key={idx}>
                {/* 開いているページの項目には、NavLink が active クラスと aria-current="page" を付ける */}
                <NavLink className='header_link' to={link.url}>{link.title}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
};

export default HeaderNav;
