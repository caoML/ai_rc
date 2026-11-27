import "./LevelBar.css";

interface Props {
  /** 当前等级 1..5，未定级传 0 / undefined */
  level?: number | null;
  /** 岗位要求等级，用于画虚线格子和要求标记 */
  req?: number | null;
  /** 证据强度 0..3，决定实心格子的配色 */
  evidence?: number | null;
}

/** 五级进度条：实心=已达等级（深浅表示证据强度），虚线=岗位要求但未达到，小三角=要求线 */
export function LevelBar({ level, req, evidence }: Props) {
  return (
    <div className="lv">
      {[1, 2, 3, 4, 5].map((i) => {
        const cls = ["seg"];
        if (level && i <= level) cls.push("on", `ev${evidence ?? 0}`);
        else if (req && i <= req) cls.push("need");
        if (req && i === req) cls.push("req");
        return <span key={i} className={cls.join(" ")} />;
      })}
    </div>
  );
}
