import {
  Alert, Button, Card, Col, DatePicker, Flex, Form, Input, Modal, Row, Select, Space, Tabs, Typography,
} from "antd";
import { CheckOutlined, ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { writeApi } from "../api/client";
import type { Meta } from "../api/types";
import { formatTime } from "../lib/format";

const { Text, Paragraph } = Typography;

const TEMPLATE = [{
  companyId: "", sourceJobId: "", title: "", category: "research", type: "graduate",
  locations: [], degree: null, degreeEvidence: "", gradYears: [], graduationEvidence: "",
  deadline: null, status: "unverified", applyUrl: "", sourceUrl: "", tags: [], description: "",
}];

interface ManualValues {
  companyId: string;
  sourceJobId: string;
  title: string;
  category: string;
  type: string;
  locations: string;
  status: string;
  applyUrl: string;
  sourceUrl?: string;
  degree?: string;
  gradYears?: string;
  degreeEvidence?: string;
  graduationEvidence?: string;
  deadline?: dayjs.Dayjs | null;
  tags?: string;
  description: string;
}

interface Props {
  open: boolean;
  meta: Meta;
  onClose: () => void;
  onChanged: () => void;
}

const split = (value?: string) =>
  String(value ?? "").split(/\s*[/，,]\s*/).map((s) => s.trim()).filter(Boolean);

export function MaintenanceModal({ open, meta, onClose, onChanged }: Props) {
  const [token, setToken] = useState("");
  const [tab, setTab] = useState("sync");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState("");
  const [manualForm] = Form.useForm<ManualValues>();

  const toast = (text: string, isError = false) => {
    setFeedback(text);
    setError(isError);
  };

  // 维护密钥曾被记录在旧页面里，这里不持久化，关闭即清空
  useEffect(() => {
    if (!open) {
      setFeedback("");
      setError(false);
    }
  }, [open]);

  const runSync = async () => {
    setBusy(true);
    toast("正在提交全量后台任务；页面关闭不会取消服务中的任务。");
    try {
      const result = await writeApi<{ runId: string; existing: boolean }>("/api/sync", {}, token);
      toast(`全量任务已${result.existing ? "在运行" : "启动"}。逐页低频读取可能需要几分钟，完成后自动刷新。`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const saveManual = async (values: ManualValues) => {
    setBusy(true);
    try {
      const job = {
        ...values,
        locations: split(values.locations),
        tags: split(values.tags),
        gradYears: split(values.gradYears).map(Number).filter((n) => Number.isInteger(n)),
        deadline: values.deadline ? values.deadline.format("YYYY-MM-DD") : null,
        sourceUrl: values.sourceUrl || undefined,
      };
      const result = await writeApi<{ imported: number }>("/api/import", [job], token);
      toast(`已保存 ${result.imported} 个岗位。可在岗位广场查看；再次提交相同 ID 可更新。`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const importBulk = async () => {
    setBusy(true);
    try {
      let body: unknown;
      try {
        body = JSON.parse(bulk);
      } catch {
        throw new Error("JSON 格式无效，请检查引号、逗号和数组括号。");
      }
      const result = await writeApi<{ imported: number }>("/api/import", body, token);
      toast(`已导入 / 更新 ${result.imported} 个真实岗位。`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const connected = meta.stats.connectedSources;

  return (
    <Modal open={open} onCancel={onClose} width={860} footer={null} title="数据维护">
      <Paragraph type="secondary" style={{ fontSize: 12 }}>
        仅维护者可写入。默认只在本机运行，密钥显示在服务启动终端；无需注册账号。
      </Paragraph>

      <Input.Password
        placeholder="填写启动终端显示的 ADMIN_TOKEN"
        autoComplete="off"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        style={{ marginBottom: 16, maxWidth: 420 }}
      />

      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: "sync",
            label: "同步数据",
            children: (
              <>
                <Row gutter={16} style={{ marginBottom: 16 }}>
                  <Col span={8}><Card size="small"><Text type="secondary" style={{ fontSize: 12 }}>官网在列岗位</Text><div style={{ fontSize: 22, fontWeight: 600 }}>{meta.stats.open}</div></Card></Col>
                  <Col span={8}><Card size="small"><Text type="secondary" style={{ fontSize: 12 }}>有岗位的企业</Text><div style={{ fontSize: 22, fontWeight: 600 }}>{meta.stats.activeCompanies}</div></Card></Col>
                  <Col span={8}><Card size="small"><Text type="secondary" style={{ fontSize: 12 }}>自动数据源 / 企业目录</Text><div style={{ fontSize: 22, fontWeight: 600 }}>{connected}<Text type="secondary" style={{ fontSize: 14 }}>/{meta.stats.companies}</Text></div></Card></Col>
                </Row>

                <Flex justify="space-between" align="center" wrap gap={12} style={{ marginBottom: 12 }}>
                  <div>
                    <Text strong>
                      {meta.sync.running
                        ? `同步中 · ${meta.sync.currentCompany || "准备数据"}`
                        : meta.lastSyncAt
                          ? meta.stats.successfulSources === connected ? "公开数据源已同步" : "部分数据源需检查"
                          : "等待首次同步"}
                    </Text>
                    <Text type="secondary" style={{ display: "block", fontSize: 12 }}>
                      {meta.sync.running
                        ? `${meta.sync.completed}/${meta.sync.total} 个来源 · 已读取 ${meta.sync.detail?.fetched ?? 0} 条`
                        : `最近运行：${formatTime(meta.lastSyncAt)} · 北京时间`}
                    </Text>
                  </div>
                  <Button type="primary" icon={<ReloadOutlined />} loading={busy} disabled={meta.sync.running} onClick={runSync}>
                    {meta.sync.running ? "正在全量同步" : "现在同步"}
                  </Button>
                </Flex>

                <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 12 }}>
                  {meta.nextSyncNote}
                </Text>

                <Space direction="vertical" size={6} style={{ width: "100%" }}>
                  {meta.companies.filter((c) => c.adapter !== "manual").map((company) => (
                    <Card key={company.id} size="small" style={{ borderColor: company.sync.status === "error" ? "#ffccc7" : undefined }}>
                      <Flex justify="space-between" gap={12} wrap>
                        <div style={{ minWidth: 0 }}>
                          <Text strong>{company.name}</Text>
                          <Text type="secondary" style={{ display: "block", fontSize: 12 }}>
                            {company.sync.error
                              ? company.sync.error
                              : `最近成功：${formatTime(company.sync.lastSuccessAt)} · 本次读取 ${company.sync.totalFetched ?? "—"} 条${company.sync.availableTotal != null ? ` / 项目可见 ${company.sync.availableTotal} 条` : ""}`}
                          </Text>
                        </div>
                        <Text type={company.sync.status === "error" ? "danger" : "secondary"} style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                          {company.sync.status === "success"
                            ? `${company.sync.complete === false ? "部分读取" : "完整分页"} · ${company.sync.matchedJobs} 个 AI 岗位`
                            : company.sync.status === "error" ? "异常 · 保留旧数据" : "等待同步"}
                        </Text>
                      </Flex>
                    </Card>
                  ))}
                </Space>
              </>
            ),
          },
          {
            key: "manual",
            label: "补录岗位",
            children: (
              <>
                <Paragraph type="secondary" style={{ fontSize: 12 }}>
                  请先核对官方原文。同一企业、同一来源岗位 ID 再次提交会更新原记录；可用于修正状态。
                </Paragraph>
                <Form form={manualForm} layout="vertical" onFinish={saveManual} requiredMark={false}
                  initialValues={{ category: "research", type: "graduate", status: "unverified" }}>
                  <Row gutter={14}>
                    <Col span={12}>
                      <Form.Item name="companyId" label="企业" rules={[{ required: true, message: "请选择企业" }]}>
                        <Select showSearch optionFilterProp="label" placeholder="请选择企业"
                          options={meta.companies.map((c) => ({ value: c.id, label: `${c.name} (${c.id})` }))} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="sourceJobId" label="来源岗位 ID"
                        rules={[{ required: true, message: "请填写 ID" }, { pattern: /^[\w.-]{1,100}$/, message: "仅允许字母、数字、下划线、点和横线" }]}>
                        <Input placeholder="官网 ID，或手工维护的唯一 ID" />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="title" label="岗位名称" rules={[{ required: true, min: 2, max: 250, message: "长度需为 2～250 字符" }]}>
                        <Input placeholder="复制官方岗位名称" />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="category" label="岗位方向">
                        <Select options={meta.categories.map((c) => ({ value: c.id, label: c.name }))} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="type" label="招聘类型">
                        <Select options={[{ value: "graduate", label: "应届校招" }, { value: "internship", label: "学生实习" }]} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="locations" label="工作地点" rules={[{ required: true, message: "请填写地点" }]}>
                        <Input placeholder="多个地点用 / 分隔" />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="status" label="招聘状态">
                        <Select options={[
                          { value: "unverified", label: "待核实" },
                          { value: "open", label: "已人工核对，官网在列" },
                          { value: "closed", label: "已截止" },
                        ]} />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="applyUrl" label="官方投递链接"
                        rules={[{ required: true, message: "请填写链接" }, { type: "url", message: "请填写有效 URL" }]}>
                        <Input placeholder="https://…" />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="sourceUrl" label="原文来源链接" rules={[{ type: "url", message: "请填写有效 URL" }]}>
                        <Input placeholder="留空则使用投递链接" />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="degree" label="最低学历">
                        <Select allowClear placeholder="未说明"
                          options={["专科", "本科", "硕士", "博士"].map((d) => ({ value: d, label: d }))} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="gradYears" label="毕业年份">
                        <Input placeholder="未说明留空；多个年份用 / 分隔" />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="degreeEvidence" label="学历要求原文"
                        dependencies={["degree"]}
                        rules={[({ getFieldValue }) => ({
                          validator(_, value) {
                            return !getFieldValue("degree") || value?.trim()
                              ? Promise.resolve()
                              : Promise.reject(new Error("填写学历时需提供官方学历原文"));
                          },
                        })]}>
                        <Input placeholder="不要把优先条件当成硬性条件" />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="graduationEvidence" label="毕业资格原文"
                        dependencies={["gradYears"]}
                        rules={[({ getFieldValue }) => ({
                          validator(_, value) {
                            return !getFieldValue("gradYears")?.trim() || value?.trim()
                              ? Promise.resolve()
                              : Promise.reject(new Error("填写毕业年份时需提供官方资格原文"));
                          },
                        })]}>
                        <Input placeholder="不要把入职年份当毕业年份" />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="deadline" label="截止日期">
                        <DatePicker style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="tags" label="技能标签">
                        <Input placeholder="Python / Agent；未说明留空" />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="description" label="完整岗位原文"
                        rules={[{ required: true, min: 20, max: 60000, message: "需为 20～60000 字符" }]}>
                        <Input.TextArea rows={7} placeholder="复制官方岗位职责、任职要求与加分项，不需要改写" />
                      </Form.Item>
                    </Col>
                  </Row>

                  <Flex justify="space-between" align="center" gap={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>来源与资格需要人工确认，系统不验证官方归属。</Text>
                    <Button type="primary" htmlType="submit" loading={busy} icon={<CheckOutlined />}>保存岗位</Button>
                  </Flex>
                </Form>
              </>
            ),
          },
          {
            key: "bulk",
            label: "批量导入",
            children: (
              <>
                <Paragraph type="secondary" style={{ fontSize: 12 }}>
                  每次最多 100 条，全部校验通过后才写入。使用目录中的企业 ID，导入不会自动访问你填写的链接。
                </Paragraph>
                <Space direction="vertical" size={10} style={{ width: "100%" }}>
                  <Button onClick={() => {
                    if (bulk.trim()) { toast("已保留当前内容；清空后才能填入字段模板。", true); return; }
                    setBulk(JSON.stringify(TEMPLATE, null, 2));
                  }}>
                    填入字段模板
                  </Button>
                  <Input.TextArea rows={14} value={bulk} onChange={(e) => setBulk(e.target.value)}
                    placeholder="[{ companyId, sourceJobId, title, … }]" style={{ fontFamily: "monospace" }} />
                  <Button type="primary" loading={busy} onClick={importBulk} disabled={!bulk.trim()}>
                    校验并导入
                  </Button>
                </Space>
              </>
            ),
          },
        ]}
      />

      {feedback && (
        <Alert style={{ marginTop: 14 }} type={error ? "error" : "success"} showIcon message={feedback} />
      )}
    </Modal>
  );
}
