import { Button, Card, Flex, Space, Tag, Tooltip, Typography } from "antd";
import { ArrowRightOutlined, BookOutlined, EnvironmentOutlined } from "@ant-design/icons";
import type { Category, Company, Job } from "../api/types";
import { formatTime, statusColor, statusLabel } from "../lib/format";

const { Text } = Typography;

interface Props {
  job: Job;
  company?: Company;
  categories: Category[];
  saved: boolean;
  onToggleSave: (id: string) => void;
  onOpenDetail: (id: string) => void;
}

export function JobCard({ job, company, categories, saved, onToggleSave, onOpenDetail }: Props) {
  const locations = job.locations.filter(Boolean).join(" / ");
  const categoryName = categories.find((c) => c.id === job.category)?.name ?? "AI 岗位";

  return (
    <Card size="small" styles={{ body: { padding: "16px 18px" } }}>
      <Flex justify="space-between" align="flex-start" gap={16} wrap>
        <div style={{ flex: "1 1 360px", minWidth: 0 }}>
          <Button
            type="link"
            onClick={() => onOpenDetail(job.id)}
            style={{ padding: 0, height: "auto", fontSize: 16, fontWeight: 600, textAlign: "left", whiteSpace: "normal" }}
          >
            {job.title}
          </Button>

          <Space size={10} wrap style={{ marginTop: 4, color: "#6b7280", fontSize: 13 }}>
            <Text strong>{company?.name ?? job.companyId}</Text>
            {locations && (
              <Tooltip title={locations}>
                <span><EnvironmentOutlined /> {locations}</span>
              </Tooltip>
            )}
            <span>{job.type === "internship" ? "学生实习" : "应届校招"}</span>
            {job.degree && <span>{job.degree}起</span>}
            {job.gradYears.length > 0 && <span>{job.gradYears.join(" / ")}届</span>}
          </Space>

          <Flex gap={8} wrap align="center" style={{ marginTop: 10 }}>
            <Tag color="blue">{categoryName}</Tag>
            {job.tags.filter(Boolean).slice(0, 2).map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
            <Tag color={statusColor(job.status)}>{statusLabel(job.status)}</Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {job.lastVerifiedAt && `${formatTime(job.lastVerifiedAt, true)}更新`}
              {job.deadline && ` · ${job.deadline}截止`}
              {job.sourceType !== "api" && " · 人工补录"}
            </Text>
          </Flex>
        </div>

        <Flex vertical align="flex-end" gap={8} style={{ flex: "0 0 auto" }}>
          {job.salary?.display && (
            <div style={{ textAlign: "right" }}>
              <div style={{ fontWeight: 600 }}>{job.salary.display}</div>
              <Text type="secondary" style={{ fontSize: 12 }}>官方薪资</Text>
            </div>
          )}
          <Space>
            <Tooltip title={saved ? "取消收藏" : "收藏"}>
              <Button
                type={saved ? "primary" : "default"}
                icon={<BookOutlined />}
                onClick={() => onToggleSave(job.id)}
                aria-label={`${saved ? "取消收藏" : "收藏"} ${job.title}`}
              />
            </Tooltip>
            <Button onClick={() => onOpenDetail(job.id)}>
              查看详情 <ArrowRightOutlined />
            </Button>
          </Space>
        </Flex>
      </Flex>
    </Card>
  );
}
