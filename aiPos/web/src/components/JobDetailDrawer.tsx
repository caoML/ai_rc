import { Alert, Button, Descriptions, Divider, Drawer, Flex, Skeleton, Space, Tag, Typography } from "antd";
import { ExportOutlined } from "@ant-design/icons";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { Category, Company, Job } from "../api/types";
import { formatTime, statusColor, statusLabel } from "../lib/format";

const { Title, Paragraph, Text } = Typography;

interface Props {
  jobId: string | null;
  companies: Company[];
  categories: Category[];
  onClose: () => void;
}

export function JobDetailDrawer({ jobId, companies, categories, onClose }: Props) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!jobId) return;
    setJob(null);
    setError("");
    setLoading(true);
    api<Job>(`/api/jobs/${encodeURIComponent(jobId)}`)
      .then(setJob)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [jobId]);

  const company = job && companies.find((c) => c.id === job.companyId);
  const categoryName = job && (categories.find((c) => c.id === job.category)?.name ?? "AI 岗位");
  const evidence = job
    ? [["学历", job.degreeEvidence], ["毕业时间", job.graduationEvidence]]
        .filter(([, v]) => v?.trim())
        .map(([label, v]) => `${label}：${v}`)
        .join("\n")
    : "";

  return (
    <Drawer
      open={Boolean(jobId)}
      onClose={onClose}
      width={720}
      title="岗位详情"
      extra={
        job && (
          <Button type="primary" href={job.applyUrl} target="_blank" rel="noopener noreferrer">
            前往官方页面 <ExportOutlined />
          </Button>
        )
      }
    >
      {loading && <Skeleton active paragraph={{ rows: 8 }} />}
      {error && <Alert type="error" message="暂时无法读取岗位" description={error} showIcon />}

      {job && (
        <>
          <Text type="secondary">
            {company?.name} · {job.region === "global" ? "海外岗位" : "国内岗位"} ·{" "}
            {job.sourceType === "api" ? "官方数据" : "人工补录"}
          </Text>
          <Title level={4} style={{ marginTop: 8 }}>{job.title}</Title>

          <Space wrap style={{ marginBottom: 16 }}>
            <Tag color="blue">{categoryName}</Tag>
            <Tag color={statusColor(job.status)}>{statusLabel(job.status)}</Tag>
            {job.tags.filter(Boolean).map((tag) => <Tag key={tag}>{tag}</Tag>)}
          </Space>

          <Descriptions
            size="small"
            column={2}
            bordered
            items={[
              { key: "loc", label: "工作地点", children: job.locations.filter(Boolean).join(" / ") || "未说明" },
              { key: "type", label: "招聘类型", children: job.type === "internship" ? "学生实习" : "应届校招" },
              { key: "degree", label: "学历条件", children: job.degree ? `${job.degree}起` : "未说明" },
              { key: "years", label: "毕业年份", children: job.gradYears.join(" / ") || "未说明" },
              { key: "deadline", label: "截止日期", children: job.deadline || "未说明" },
              {
                key: "verified",
                label: "最近更新",
                children: job.lastVerifiedAt ? `${formatTime(job.lastVerifiedAt)}（北京时间）` : "未记录",
              },
            ]}
          />

          {evidence && (
            <Alert
              style={{ marginTop: 16 }}
              type="info"
              message="资格要求原文"
              description={<pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{evidence}</pre>}
            />
          )}

          {job.salary?.display && (
            <>
              <Divider orientation="left" plain>官方薪资</Divider>
              <Text strong style={{ fontSize: 16 }}>{job.salary.display}</Text>
              {job.salary.evidence && <Paragraph type="secondary">{job.salary.evidence}</Paragraph>}
              {job.salary.sourceUrl && (
                <a href={job.salary.sourceUrl} target="_blank" rel="noopener noreferrer">薪资来源 ↗</a>
              )}
            </>
          )}

          {job.description?.trim() && (
            <>
              <Divider orientation="left" plain>岗位原文</Divider>
              <Paragraph style={{ whiteSpace: "pre-wrap" }}>{job.description}</Paragraph>
            </>
          )}

          {job.bonus?.length ? (
            <>
              <Divider orientation="left" plain>加分项</Divider>
              <Paragraph style={{ whiteSpace: "pre-wrap" }}>{job.bonus.join("\n")}</Paragraph>
            </>
          ) : null}

          <Divider />
          <Flex vertical gap={4}>
            {job.sourceJobId && <Text type="secondary" style={{ fontSize: 12 }}>岗位 ID：{job.sourceJobId}</Text>}
            {job.firstSeenAt && (
              <Text type="secondary" style={{ fontSize: 12 }}>首次收录：{formatTime(job.firstSeenAt)}</Text>
            )}
            {job.sourceUrl && (
              <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>
                数据来源 ↗
              </a>
            )}
            <Text type="secondary" style={{ fontSize: 12 }}>
              {job.status === "closed"
                ? "已截止"
                : job.status === "unverified"
                  ? "待核实 · 请在官网确认投递状态"
                  : "投递以企业官网为准"}
            </Text>
          </Flex>
        </>
      )}
    </Drawer>
  );
}
