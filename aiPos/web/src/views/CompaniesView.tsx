import { Avatar, Button, Card, Col, Empty, Flex, Input, Radio, Row, Space, Tag, Typography } from "antd";
import { ArrowRightOutlined, SearchOutlined } from "@ant-design/icons";
import { useState } from "react";
import type { Meta } from "../api/types";
import { companyInitials, formatTime } from "../lib/format";

const { Title, Text, Paragraph } = Typography;

interface Props {
  meta: Meta;
  onPickCompany: (companyId: string) => void;
  onOpenMaintenance: () => void;
}

const BADGE: Record<string, { text: string; color: string }> = {
  success: { text: "API 已同步", color: "green" },
  error: { text: "同步异常", color: "red" },
  pending: { text: "API 待同步", color: "default" },
  manual: { text: "人工 / 待接入", color: "gold" },
};

export function CompaniesView({ meta, onPickCompany, onOpenMaintenance }: Props) {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");

  const list = meta.companies.filter((company) => {
    const q = query.trim().toLowerCase();
    const matchQuery = !q || company.name.toLowerCase().includes(q) || company.id.includes(q);
    const matchSource = !source || (source === "api" ? company.adapter !== "manual" : company.adapter === source);
    return matchQuery && matchSource;
  });

  return (
    <>
      <Flex justify="space-between" align="flex-end" wrap gap={16} style={{ marginBottom: 18 }}>
        <div>
          <Text type="secondary" style={{ fontSize: 11, letterSpacing: 2 }}>SOURCE DIRECTORY</Text>
          <Title level={4} style={{ margin: "4px 0" }}>{meta.stats.companies} 家企业，一个入口</Title>
          <Text type="secondary">目录收录 ≠ 已接通 API。每个数据源的状态都在这里。</Text>
        </div>
        <Button type="primary" onClick={onOpenMaintenance}>
          同步与补录 <ArrowRightOutlined />
        </Button>
      </Flex>

      <Flex gap={12} wrap style={{ marginBottom: 16 }}>
        <Input
          style={{ flex: "1 1 260px", maxWidth: 360 }}
          prefix={<SearchOutlined />}
          placeholder="搜索企业"
          allowClear
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Radio.Group
          value={source}
          onChange={(e) => setSource(e.target.value)}
          optionType="button"
          buttonStyle="solid"
          options={[
            { value: "", label: "全部" },
            { value: "api", label: "已接入 API" },
            { value: "manual", label: "待接入 / 人工" },
          ]}
        />
      </Flex>

      {list.length === 0 ? (
        <Card><Empty description="没有找到这家企业，试试其他名称或切换数据源类型。" /></Card>
      ) : (
        <Row gutter={[16, 16]}>
          {list.map((company) => {
            const badge = BADGE[company.sync.status] ?? BADGE.pending;
            return (
              <Col key={company.id} xs={24} sm={12} xl={8}>
                <Card size="small" style={{ height: "100%" }}>
                  <Flex gap={12} align="flex-start">
                    <Avatar shape="square" size={40} style={{ background: "#f0f2f5", color: "#1f2433", flex: "none" }}>
                      {companyInitials(company.name)}
                    </Avatar>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Flex justify="space-between" align="flex-start" gap={8}>
                        <div>
                          <Text strong>{company.name}</Text>
                          <Text type="secondary" style={{ fontSize: 12, display: "block" }}>
                            {company.region === "global" ? "海外企业" : "国内企业"}
                          </Text>
                        </div>
                        <Tag color={badge.color} style={{ marginInlineEnd: 0 }}>{badge.text}</Tag>
                      </Flex>
                    </div>
                  </Flex>

                  <Paragraph type="secondary" style={{ fontSize: 12, margin: "12px 0 8px" }}>
                    {company.note}
                  </Paragraph>
                  {company.sync.error && (
                    <Text type="danger" style={{ fontSize: 12, display: "block", marginBottom: 8 }}>
                      {company.sync.error}
                    </Text>
                  )}
                  {company.sync.lastSuccessAt && (
                    <Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 8 }}>
                      最近成功：{formatTime(company.sync.lastSuccessAt)}
                    </Text>
                  )}

                  <Flex justify="space-between" align="center" gap={8}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {company.jobCount} 个在列 / 待核实岗位
                    </Text>
                    <Space size={4}>
                      {company.jobCount > 0 && (
                        <Button size="small" type="link" onClick={() => onPickCompany(company.id)}>看岗位</Button>
                      )}
                      <Button size="small" type="link" href={company.careerUrl} target="_blank" rel="noopener noreferrer">
                        {company.note.includes("仅收录公司官网") ? "公司官网" : "招聘入口"} ↗
                      </Button>
                    </Space>
                  </Flex>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}
    </>
  );
}
