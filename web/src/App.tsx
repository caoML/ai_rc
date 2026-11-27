import { App as AntApp, Button, Card, Popconfirm, Segmented, Spin, Steps } from "antd";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api/client";
import type { Meta, Session } from "./api/types";
import { PendingStep } from "./steps/PendingStep";
import { ProfileStep } from "./steps/ProfileStep";

const STEPS = ["基础信息", "上传材料", "能力认领", "经历访谈", "能力总览"];
const SID_KEY = "sid";

type View = "assess" | "review";

function stepOfStage(session: Session | null): number {
  if (!session) return 1;
  if (session.stage === "materials") return 2;
  if (session.stage === "interview") return 4;
  return 5;
}

/** 材料未解析完只能走到能力认领，之后全部步骤解锁 */
function maxStep(session: Session | null): number {
  if (!session) return 1;
  return session.stage === "materials" ? 3 : 5;
}

export default function App() {
  const { message } = AntApp.useApp();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [fatal, setFatal] = useState("");
  const [view, setView] = useState<View>("assess");
  const [step, setStep] = useState(1);

  const loadSession = useCallback(async (sid: string): Promise<Session | null> => {
    try {
      return await api<Session>(`/api/sessions/${sid}`);
    } catch {
      localStorage.removeItem(SID_KEY);
      return null;
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setMeta(await api<Meta>("/api/meta"));
        const sid = localStorage.getItem(SID_KEY);
        const s = sid ? await loadSession(sid) : null;
        setSession(s);
        setStep(stepOfStage(s));
      } catch (e) {
        setFatal((e as Error).message);
      }
    })();
  }, [loadSession]);

  const reset = () => {
    localStorage.removeItem(SID_KEY);
    setSession(null);
    setView("assess");
    setStep(1);
  };

  const onCreated = (created: Session) => {
    localStorage.setItem(SID_KEY, created.id);
    setSession(created);
    setStep(2);
    message.success("评估已创建");
  };

  const max = maxStep(session);

  return (
    <>
      <header className="app-header">
        <div className="app-logo">AI 校招陪跑<small>能力评估</small></div>
        <Segmented<View>
          value={view}
          onChange={setView}
          options={[
            { value: "assess", label: "能力评估" },
            { value: "review", label: "审核后台" },
          ]}
          style={{ flex: 1, justifySelf: "start", flexGrow: 0 }}
        />
        <Popconfirm
          title="开始一次新的评估？"
          description="当前评估记录仍保留在数据库中。"
          okText="新建"
          cancelText="取消"
          disabled={!session}
          onConfirm={reset}
        >
          <Button type="text" onClick={() => !session && reset()}>新建评估</Button>
        </Popconfirm>
      </header>

      <main className="app-main">
        {fatal && <Card><div className="app-empty">服务不可用：{fatal}</div></Card>}
        {!fatal && !meta && <Card><div className="app-empty"><Spin /> 加载中…</div></Card>}

        {!fatal && meta && view === "assess" && (
          <>
            <Steps
              className="app-stepper"
              size="small"
              current={step - 1}
              onChange={(i) => i + 1 <= max && setStep(i + 1)}
              items={STEPS.map((title, i) => ({ title, disabled: i + 1 > max }))}
            />
            {step === 1 ? (
              <ProfileStep
                meta={meta}
                session={session}
                onCreated={onCreated}
                onNext={() => setStep(2)}
              />
            ) : (
              <PendingStep title={STEPS[step - 1]} />
            )}
          </>
        )}

        {!fatal && meta && view === "review" && <PendingStep title="新技能审核" />}
      </main>
    </>
  );
}
