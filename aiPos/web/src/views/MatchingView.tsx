import { Alert, Button, Card, Checkbox, Col, Collapse, Divider, Flex, Form, Input, InputNumber, Row, Select, Space, Statistic, Tag, Typography } from "antd";
import { ArrowRightOutlined } from "@ant-design/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { extractSkills, recommend, type Group, type Recommendation, type RecommendResult } from "@engine";
import { api } from "../api/client";
import type { Category, Company, Job, Meta } from "../api/types";
import { JobCard } from "../components/JobCard";

const { Title, Text, Paragraph } = Typography;

const GROUP_LABEL: Record<Group, string> = {
  priority: "优先了解",
  confirm: "相关 · 待确认资格",
  explore: "探索候选 · 证据不足",
  excluded: "已排除",
};

const GROUP_COLOR: Record<Group, string> = {
  priority: "green",
  confirm: "gold",
  explore: "default",
  excluded: "red",
};

const EXAMPLE = {
  experiences:
    "虚构示例：我在课程项目中使用 Python 和 SQL 分析用户数据，使用 PyTorch 完成图像分类模型训练，学习了机器学习与计算机视觉。另一个项目使用大模型和 RAG 开发问答应用，并实现 Agent 工具调用。",
  degree: "本科",
  year: 2028,
  months: 3,
  category: "application",
  type: "internship",
  city: "北京",
};

interface FormValues {
  experiences: string;
  degree?: string;
  year?: number | null;
  type?: string;
  months?: number | null;
  category?: string;
  city?: string;
}

interface Props {
  meta: Meta;
  favorites: Set<string>;
  onToggleSave: (id: string) => void;
  onOpenDetail: (id: string) => void;
}

export function MatchingView({ meta, favorites, onToggleSave, onOpenDetail }: Props) {
  const [form] = Form.useForm<FormValues>();
  const experiences = Form.useWatch("experiences", form) ?? "";
  const [mode, setMode] = useState<"local" | "model">("local");
  const [modelStatus, setModelStatus] = useState<{ available: boolean; model?: string }>({ available: false });
  const [consent, setConsent] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<RecommendResult<Job> | null>(null);
  const [remoteInfo, setRemoteInfo] = useState<{ model: string; shortlisted: number; warning?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const generation = useRef(0);
  const controller = useRef<AbortController>();

  // 模型可用性探测：不可用时直接禁用远程选项，而不是让用户点了才失败
  useEffect(() => {
    api<{ available: boolean; model?: string }>("/api/matching/model/status")
      .then(setModelStatus)
      .catch(() => setModelStatus({ available: false }));
  }, []);

  const skills = extractSkills(experiences).filter((s) => !excluded.has(s.name));

  const clearResults = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    setResult(null);
    setRemoteInfo(null);
    setMessage("");
  }, []);

  const submit = async (values: FormValues) => {
    const current = ++generation.current;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    const remote = mode === "model";
    if (remote && !consent) {
      setMessage("请先检查输入并同意本次远程分析。");
      return;
    }
    setBusy(true);
    setMessage(remote ? "已授权远程分析，正在提取经历并精排候选，最多等待 90 秒…" : "读取公开岗位；经历不会发送到服务器…");
    try {
      const input = { ...values, excludedSkills: [...excluded] };
      const signal = AbortSignal.any([
        next.signal,
        AbortSignal.timeout(remote ? 100000 : 30000),
      ]);
      if (remote) {
        const status = await api<{ accessToken: string }>("/api/matching/model/status", { signal });
        if (current !== generation.current) return;
        const data = await api<RecommendResult<Job> & { model: string; shortlisted: number; warning?: string }>(
          "/api/matching/model",
          {
            method: "POST",
            headers: { "content-type": "application/json", "x-model-access": status.accessToken },
            body: JSON.stringify({ ...input, consent: true }),
            signal,
          },
        );
        if (current !== generation.current) return;
        setResult(data);
        setRemoteInfo({ model: data.model, shortlisted: data.shortlisted, warning: data.warning });
      } else {
        const catalog = await api<{ jobs: Job[] }>("/api/matching/catalog", { signal });
        if (current !== generation.current) return;
        setResult(recommend<Job>(input, catalog.jobs));
        setRemoteInfo(null);
      }
    } catch (e) {
      if (current !== generation.current) return;
      setMessage(`未能生成：${(e as Error).message}`);
    } finally {
      if (current === generation.current) {
        setBusy(false);
        if (remote) setConsent(false);
      }
    }
  };

  const summary = result
    ? `扫描 ${result.scanned} 个岗位${remoteInfo ? ` · ${remoteInfo.model}精排 ${remoteInfo.shortlisted} 条` : ""} · 展示 ${result.results.length} 条`
    : "从真实岗位库中寻找相关机会";

  return (
    <Row gutter={[20, 20]}>
      <Col xs={24} lg={10} xl={9}>
        <Card>
          <Flex justify="space-between" align="baseline">
            <Title level={5} style={{ margin: 0 }}>你的经历与目标</Title>
            <Button
              type="link"
              size="small"
              onClick={() => {
                if (form.getFieldValue("experiences")?.trim()) {
                  setMessage("已保留你的经历。请先清空再填入虚构示例。");
                  return;
                }
                setExcluded(new Set());
                form.setFieldsValue(EXAMPLE);
                clearResults();
                setMessage("已填入虚构经历，仅用于试用；岗位仍来自真实数据库。");
              }}
            >
              试用虚构示例
            </Button>
          </Flex>
          <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6 }}>
            不要填写姓名、电话、身份证等信息。说明实际做过的事，不把愿望当作经历。
          </Paragraph>

          <Form form={form} layout="vertical" onFinish={submit} requiredMark={false}
            onValuesChange={() => { setConsent(false); clearResults(); }}>
            <Form.Item label="分析方式">
              <Select
                value={mode}
                onChange={(v) => { setMode(v); setConsent(false); clearResults(); }}
                options={[
                  { value: "local", label: "本地规则 · 不上传经历" },
                  {
                    value: "model",
                    disabled: !modelStatus.available,
                    label: modelStatus.available ? `模型辅助 · ${modelStatus.model}` : "模型辅助 · 未配置",
                  },
                ]}
              />
            </Form.Item>

            {mode === "model" && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 16 }}
                message="远程分析会发送经历文本"
                description="上方经历文本、学历／年份／实习月数及偏好会发送到本站后端；经历与候选岗位原文会转发至已配置的模型服务。本站不保存经历和结果。当前是局域网 HTTP，请仅用匿名经历试用。"
                action={
                  <Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)}>
                    我已检查并同意
                  </Checkbox>
                }
              />
            )}

            <Form.Item
              name="experiences"
              label="经历描述"
              rules={[
                { required: true, message: "请填写经历" },
                { min: 20, message: "经历请填写 20～10000 字，尽量说明你做过什么" },
                { max: 10000, message: "经历请填写 20～10000 字，尽量说明你做过什么" },
              ]}
            >
              <Input.TextArea
                rows={8}
                placeholder="例如：用 Python 和 SQL 分析用户数据；在课程项目中使用 PyTorch 训练图像分类模型。请区分做过的事与计划学习的内容。"
              />
            </Form.Item>

            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="degree" label="当前在读／已获学历">
                  <Select allowClear placeholder="暂不填写"
                    options={["专科", "本科", "硕士", "博士"].map((d) => ({ value: d, label: d }))} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="year" label="毕业年份">
                  <InputNumber style={{ width: "100%" }} min={2020} max={2040} placeholder="如 2027" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="type" label="招聘类型">
                  <Select allowClear placeholder="校招 + 实习"
                    options={[{ value: "internship", label: "学生实习" }, { value: "graduate", label: "应届校招" }]} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="months" label="连续实习月数">
                  <InputNumber style={{ width: "100%" }} min={1} max={24} placeholder="可选，如 3" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="category" label="偏好方向">
                  <Select allowClear placeholder="先探索方向"
                    options={meta.categories.map((c: Category) => ({ value: c.id, label: c.name }))} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="city" label="偏好城市">
                  <Input maxLength={50} placeholder="可选，如 北京" />
                </Form.Item>
              </Col>
            </Row>

            <Card size="small" style={{ background: "#fafafa", marginBottom: 16 }}>
              <Text strong style={{ fontSize: 13 }}>已识别的经历关键词</Text>
              <Paragraph type="secondary" style={{ fontSize: 12, margin: "4px 0 8px" }}>
                {skills.length ? "仅识别明确提到的关键词，不代表已验证熟练程度。" : "暂未识别可对照的关键词，可补充工具、方法和实际任务。"}
              </Paragraph>
              <Flex gap={6} wrap>
                {skills.map((skill) => (
                  <Tag
                    key={skill.name}
                    closable
                    onClose={(e) => {
                      e.preventDefault();
                      setExcluded((prev) => new Set(prev).add(skill.name));
                      setConsent(false);
                      clearResults();
                    }}
                    title={skill.evidence}
                  >
                    {skill.name}
                  </Tag>
                ))}
              </Flex>
              {excluded.size > 0 && (
                <Button type="link" size="small" style={{ paddingLeft: 0 }}
                  onClick={() => { setExcluded(new Set()); setConsent(false); clearResults(); }}>
                  恢复已排除的 {excluded.size} 项
                </Button>
              )}
            </Card>

            <Flex gap={10} justify="flex-end">
              <Button onClick={() => { form.resetFields(); setExcluded(new Set()); setConsent(false); clearResults(); }}>
                清空
              </Button>
              <Button type="primary" htmlType="submit" loading={busy} icon={<ArrowRightOutlined />}>
                生成推荐清单
              </Button>
            </Flex>
          </Form>

          {message && <Alert style={{ marginTop: 14 }} type="info" showIcon message={message} />}
        </Card>
      </Col>

      <Col xs={24} lg={14} xl={15}>
        <Flex justify="space-between" align="baseline" wrap gap={8} style={{ marginBottom: 10 }}>
          <Title level={5} style={{ margin: 0 }}>推荐清单</Title>
          <Text type="secondary" style={{ fontSize: 12 }}>{summary}</Text>
        </Flex>
        <Paragraph type="secondary" style={{ fontSize: 12 }}>
          当前岗位库主要覆盖 AI 技术方向。本地模式按关键词排序；模型模式对照任务、能力与可迁移经历，仅精排召回候选。
          分数不是录用概率；专业、到岗安排及其他资格仍需看完整要求。
        </Paragraph>

        {!result && (
          <Card>
            <div style={{ textAlign: "center", padding: "48px 0" }}>
              <Title level={5} type="secondary">从经历出发，而不是从岗位名称出发</Title>
              <Text type="secondary">填写左侧内容，或试用虚构示例。结果会给出匹配证据、尚未体现的能力与需要确认的条件。</Text>
            </div>
          </Card>
        )}

        {result && (
          <>
            <Card size="small" style={{ marginBottom: 14 }}>
              <Row gutter={16}>
                <Col span={6}><Statistic title="优先了解" value={result.counts.priority} valueStyle={{ color: "#2b8a3e" }} /></Col>
                <Col span={6}><Statistic title="待确认" value={result.counts.confirm} valueStyle={{ color: "#e8590c" }} /></Col>
                <Col span={6}><Statistic title="证据不足" value={result.counts.explore} /></Col>
                <Col span={6}><Statistic title="明确冲突已排除" value={result.counts.excluded} valueStyle={{ color: "#c92a2a" }} /></Col>
              </Row>
            </Card>

            {remoteInfo?.warning && (
              <Alert type="warning" showIcon style={{ marginBottom: 14 }} message={remoteInfo.warning} />
            )}

            <Space direction="vertical" size={14} style={{ width: "100%" }}>
              {result.results.length === 0 && (
                <Card>
                  <Text type="secondary">
                    暂时没有符合基本条件的候选。可调整招聘类型，或核对已填写的资格。不要为获得推荐修改真实学历和毕业年份。
                  </Text>
                </Card>
              )}
              {result.results.map((item) => (
                <RecommendationCard
                  key={item.job.id}
                  item={item}
                  meta={meta}
                  saved={favorites.has(item.job.id)}
                  onToggleSave={onToggleSave}
                  onOpenDetail={onOpenDetail}
                />
              ))}
            </Space>
          </>
        )}
      </Col>
    </Row>
  );
}

function RecommendationCard({
  item, meta, saved, onToggleSave, onOpenDetail,
}: {
  item: Recommendation<Job>;
  meta: Meta;
  saved: boolean;
  onToggleSave: (id: string) => void;
  onOpenDetail: (id: string) => void;
}) {
  const pending = item.eligibility.checks.filter((c) => c.state === "unknown").map((c) => c.label);
  const gaps = item.gaps.slice(0, 5).map((g) => g.name);

  return (
    <div>
      <Flex align="center" gap={10} style={{ marginBottom: 8 }}>
        <Tag color={GROUP_COLOR[item.group]}>{GROUP_LABEL[item.group]}</Tag>
        {item.score ? (
          <Text strong>{item.score.value}<Text type="secondary" style={{ fontSize: 12 }}>/100</Text></Text>
        ) : (
          <Text type="secondary">暂不评分</Text>
        )}
      </Flex>

      <JobCard
        job={item.job}
        company={meta.companies.find((c: Company) => c.id === item.job.companyId)}
        categories={meta.categories}
        saved={saved}
        onToggleSave={onToggleSave}
        onOpenDetail={onOpenDetail}
      />

      <Card size="small" style={{ marginTop: 8, background: "#fbfcfe" }}>
        {item.matched.length > 0 ? (
          <Collapse
            ghost
            size="small"
            items={[{
              key: "m",
              label: `查看 ${item.matched.length} 个关键词对应及证据`,
              children: (
                <>
                  <ul style={{ paddingLeft: 18, margin: 0 }}>
                    {item.matched.map((m) => (
                      <li key={m.name} style={{ marginBottom: 6 }}>
                        <Text strong>{m.name}{m.bonus ? " · 加分项" : ""}</Text>
                        <div><Text type="secondary" style={{ fontSize: 12 }}>你的经历：{m.studentEvidence}</Text></div>
                        <div><Text type="secondary" style={{ fontSize: 12 }}>岗位原文：{m.jobEvidence}</Text></div>
                      </li>
                    ))}
                  </ul>
                  <Text type="secondary" style={{ fontSize: 12 }}>关键词重合不等于掌握了岗位要求的深度。</Text>
                </>
              ),
            }]}
          />
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>尚无足够的核心关键词对应，不作为高匹配推荐。</Text>
        )}

        {gaps.length > 0 && (
          <Paragraph style={{ fontSize: 12, margin: "8px 0 0" }}>
            <Text strong>经历尚未体现：</Text>
            {gaps.join("、")}。可补充相关经历，不代表你不会。
          </Paragraph>
        )}

        {pending.length > 0 && (
          <Paragraph style={{ fontSize: 12, margin: "6px 0 0" }}>
            <Text strong>需要确认：</Text>
            {pending.join("；")}
          </Paragraph>
        )}

        {item.score && (
          <>
            <Divider style={{ margin: "8px 0" }} />
            <Flex gap={14} wrap>
              {item.score.dimensions.map((d) => (
                <Text key={d.label} type="secondary" style={{ fontSize: 12 }}>{d.label} {d.value}%</Text>
              ))}
            </Flex>
          </>
        )}
      </Card>
    </div>
  );
}
