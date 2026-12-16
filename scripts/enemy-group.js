// 敵の選択の 2 段目の区分を、enemy.group_name（入力用）から enemy_group と enemy.group_no に変換する。
//
//   node scripts/enemy-group.js
//
// 区分の番号（group_no）は enemy_class ごとに 1 からの連番で、区分の中でいちばん小さい enemy_class_no の順に付ける。
// 実行するたびに作り直すので、番号は変わることがある（番号は利用者の保存データには入らない）。
// group_name が空欄の敵は group_no も空欄にする。enemy.xlsm の「総入替」をすると group_no が空欄に戻るので、
// そのあとにも実行する（export-data.js の出力前のチェックで、変換し忘れを調べる）。
//
// 接続には psql を使う。パスワードは pgpass.conf から読まれるので、ここには書かない。
const { spawnSync } = require("child_process");

const PSQL_ARGS = ["-X", "-w", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-d", "postgres", "-U", "postgres", "-f", "-"];

const SQL = `
begin;
update enemy set group_name = nullif(btrim(group_name), '') where group_name is distinct from nullif(btrim(group_name), '');
delete from enemy_group;
insert into enemy_group (enemy_class, group_no, group_name)
select enemy_class, row_number() over (partition by enemy_class order by min(enemy_class_no)), group_name
  from enemy
 where group_name is not null
 group by enemy_class, group_name;
update enemy e set group_no = g.group_no
  from enemy_group g
 where g.enemy_class = e.enemy_class and g.group_name = e.group_name
   and e.group_no is distinct from g.group_no;
update enemy set group_no = null where group_name is null and group_no is not null;
commit;
select g.enemy_class || ' ' || g.group_no || ': ' || g.group_name || '（' || count(e.enemy_class_no) || ' 件）'
  from enemy_group g
  join enemy e on e.enemy_class = g.enemy_class and e.group_no = g.group_no
 group by g.enemy_class, g.group_no, g.group_name
 order by g.enemy_class, g.group_no;
`;

function main() {
    const result = spawnSync("psql", PSQL_ARGS, {
        input: SQL,
        encoding: "utf8",
        env: { ...process.env, PGCLIENTENCODING: "UTF8" },
    });
    if (result.error) throw new Error(`psql を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(result.stderr.trim());
    const lines = result.stdout.replace(/\r\n/g, "\n").split("\n").filter((line) => line !== "");
    console.log(lines.length > 0 ? `区分（enemy_class 番号: 名前）\n${lines.join("\n")}` : "区分はありません（group_name がすべて空欄）");
}

try {
    main();
} catch (e) {
    console.error(e.message);
    process.exit(1);
}
