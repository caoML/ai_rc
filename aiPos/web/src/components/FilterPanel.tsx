import { Button, Card, Checkbox, Flex, Radio, Select, Space, Typography } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import type { Filters, Meta } from "../api/types";

const { Title, Text } = Typography;

interface Props {
  meta: Meta;
  filters: Filters;
  onChange: <K extends keyof Filters>(key: K, value: Filters[K]) => void;
  onReset: () => void;
  onSearch: () => void;
}

export function FilterPanel({ meta, filters, onChange, onReset, onSearch }: Props) {
  const currentYear = new Date().getFullYear();
  const years = [...new Set([...meta.years, currentYear, currentYear + 1, currentYear + 2, currentYear + 3])].sort();

  return (
    <Card styles={{ body: { padding: 20 } }}>
      <Flex justify="space-between" align="baseline" style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0 }}>找到适合你的</Title>
        <Text type="secondary" style={{ fontSize: 12 }}>条件实时生效</Text>
      </Flex>

      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <div>
          <Text strong style={{ fontSize: 13 }}>岗位方向</Text>
          <Flex gap={6} wrap style={{ marginTop: 8 }}>
            {[{ id: "", name: "全部方向" }, ...meta.categories].map((category) => (
              <Button
                key={category.id || "all"}
                size="small"
                type={filters.category === category.id ? "primary" : "default"}
                onClick={() => onChange("category", category.id)}
              >
                {category.name}
              </Button>
            ))}
          </Flex>
        </div>

        <div>
          <Text strong style={{ fontSize: 13 }}>招聘类型</Text>
          <Radio.Group
            style={{ marginTop: 8, display: "block" }}
            value={filters.type}
            onChange={(e) => onChange("type", e.target.value)}
            optionType="button"
            buttonStyle="solid"
            size="small"
            options={[
              { value: "", label: "全部" },
              { value: "graduate", label: "校招" },
              { value: "internship", label: "实习" },
            ]}
          />
        </div>

        <Flex gap={10}>
          <label style={{ flex: 1 }}>
            <Text style={{ fontSize: 13 }}>我的学历</Text>
            <Select
              style={{ width: "100%", marginTop: 4 }}
              value={filters.degree}
              onChange={(v) => onChange("degree", v)}
              options={[
                { value: "", label: "不限" },
                ...["专科", "本科", "硕士", "博士"].map((d) => ({ value: d, label: d })),
              ]}
            />
          </label>
          <label style={{ flex: 1 }}>
            <Text style={{ fontSize: 13 }}>毕业年份</Text>
            <Select
              style={{ width: "100%", marginTop: 4 }}
              value={filters.year}
              onChange={(v) => onChange("year", v)}
              options={[{ value: "", label: "不限" }, ...years.map((y) => ({ value: String(y), label: `${y} 年` }))]}
            />
          </label>
        </Flex>

        <div>
          <Checkbox
            checked={filters.includeUnknown}
            onChange={(e) => onChange("includeUnknown", e.target.checked)}
          >
            包含资格未说明的岗位
          </Checkbox>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 6 }}>
            学历按提取到的最低要求筛选，不代表已通过全部资格条件。
          </Text>
        </div>

        <label>
          <Text style={{ fontSize: 13 }}>工作地点</Text>
          <Select
            style={{ width: "100%", marginTop: 4 }}
            showSearch
            value={filters.city}
            onChange={(v) => onChange("city", v)}
            options={[{ value: "", label: "所有地点" }, ...meta.cities.map((c) => ({ value: c, label: c }))]}
          />
        </label>

        <label>
          <Text style={{ fontSize: 13 }}>地区</Text>
          <Select
            style={{ width: "100%", marginTop: 4 }}
            value={filters.region}
            onChange={(v) => onChange("region", v)}
            options={[
              { value: "", label: "国内 + 海外" },
              { value: "china", label: "国内" },
              { value: "global", label: "海外" },
            ]}
          />
        </label>

        <label>
          <Text style={{ fontSize: 13 }}>公司</Text>
          <Select
            style={{ width: "100%", marginTop: 4 }}
            showSearch
            optionFilterProp="label"
            value={filters.company}
            onChange={(v) => onChange("company", v)}
            options={[
              { value: "", label: "全部公司" },
              ...meta.companies.map((c) => ({
                value: c.id,
                label: `${c.name}${c.jobCount ? ` · ${c.jobCount}` : ""}`,
              })),
            ]}
          />
        </label>

        <label>
          <Text style={{ fontSize: 13 }}>岗位状态</Text>
          <Select
            style={{ width: "100%", marginTop: 4 }}
            value={filters.status}
            onChange={(v) => onChange("status", v)}
            options={[
              { value: "open", label: "官网在列" },
              { value: "", label: "所有状态" },
              { value: "unverified", label: "待核实" },
              { value: "closed", label: "已截止" },
            ]}
          />
        </label>

        <Card size="small" style={{ background: "#fafafa" }}>
          <Text strong style={{ fontSize: 13 }}>别被「加分项」劝退</Text>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 4 }}>
            最低条件与优先条件并不相同。查看原文，给自己多一个机会。
          </Text>
        </Card>

        <Flex gap={8}>
          <Button style={{ flex: 1 }} onClick={onReset}>重置</Button>
          <Button style={{ flex: 1 }} type="primary" icon={<SearchOutlined />} onClick={onSearch}>
            查看结果
          </Button>
        </Flex>
      </Space>
    </Card>
  );
}
