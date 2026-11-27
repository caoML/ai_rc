import { Button, Card, Col, Empty, Flex, Input, Pagination, Row, Select, Space, Spin, Typography } from "antd";
import { DownloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useEffect, useRef, useState } from "react";
import { api, buildQuery } from "../api/client";
import type { Filters, JobsResult, Meta } from "../api/types";
import { FilterPanel } from "../components/FilterPanel";
import { JobCard } from "../components/JobCard";

const { Title, Text } = Typography;
const QUICK_QUERIES = ["大模型", "machine learning", "Agent", "PhD"];

interface Props {
  meta: Meta;
  filters: Filters;
  setFilter: <K extends keyof Filters>(key: K, value: Filters[K]) => void;
  onReset: () => void;
  favoritesView: boolean;
  favorites: Set<string>;
  onToggleSave: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onSwitchView: (view: string) => void;
}

export function JobsView({
  meta, filters, setFilter, onReset, favoritesView, favorites, onToggleSave, onOpenDetail, onSwitchView,
}: Props) {
  const [result, setResult] = useState<JobsResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [search, setSearch] = useState(filters.q);
  const listTop = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>();

  // 收藏视图下把收藏 id 一并传给后端，由后端按同一套筛选逻辑过滤
  const ids = favoritesView ? [...favorites] : undefined;
  const queryKey = buildQuery(filters, { page, pageSize, ids }).toString();

  useEffect(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    setError("");
    api<JobsResult>(`/api/jobs?${queryKey}`, { signal: current.signal })
      .then((data) => {
        if (current.signal.aborted) return;
        setResult(data);
        const maxPage = Math.max(1, Math.ceil(data.total / data.pageSize));
        if (page > maxPage) setPage(maxPage);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError" && !current.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!current.signal.aborted) setLoading(false);
      });
    return () => current.abort();
  }, [queryKey, page]);

  useEffect(() => setPage(1), [buildQuery(filters).toString()]);
  useEffect(() => setSearch(filters.q), [filters.q]);

  const scrollToList = () => listTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  const companyChips = [
    { id: "", name: "全部公司" },
    ...meta.companies.filter((c) => c.jobCount > 0 || c.id === filters.company),
  ];

  return (
    <Row gutter={[20, 20]}>
      <Col xs={24} lg={7} xl={6}>
        <FilterPanel
          meta={meta}
          filters={filters}
          onChange={setFilter}
          onReset={onReset}
          onSearch={() => {
            setFilter("q", search.trim());
            scrollToList();
          }}
        />
      </Col>

      <Col xs={24} lg={17} xl={18}>
        <div ref={listTop} />
        <Flex justify="space-between" align="center" wrap gap={12} style={{ marginBottom: 14 }}>
          <Title level={4} style={{ margin: 0 }}>
            {favoritesView ? "我的岗位收藏" : "AI 岗位广场"}{" "}
            <Text type="secondary" style={{ fontSize: 15 }}>{result?.total ?? "—"}</Text>
          </Title>
          <Button
            icon={<DownloadOutlined />}
            href={`/api/export?${buildQuery(filters, { ids }).toString()}`}
          >
            导出清单
          </Button>
        </Flex>

        <Card size="small" style={{ marginBottom: 14 }}>
          <Flex gap={10} wrap>
            <Input
              style={{ flex: "1 1 280px" }}
              prefix={<SearchOutlined />}
              placeholder="搜索岗位、企业或技能，比如 Agent"
              allowClear
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onPressEnter={() => setFilter("q", search.trim())}
            />
            <Select
              style={{ width: 140 }}
              value={filters.sort}
              onChange={(v) => setFilter("sort", v)}
              options={[
                { value: "verified", label: "最近核验" },
                { value: "new", label: "最新收录" },
                { value: "deadline", label: "即将截止" },
              ]}
            />
          </Flex>

          <Flex gap={6} wrap align="center" style={{ marginTop: 12 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>公司筛选</Text>
            {companyChips.map((company) => (
              <Button
                key={company.id || "all"}
                size="small"
                type={filters.company === company.id ? "primary" : "default"}
                onClick={() => setFilter("company", company.id)}
              >
                {company.name}
              </Button>
            ))}
          </Flex>

          <Flex gap={6} wrap align="center" style={{ marginTop: 10 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>从这里开始</Text>
            {QUICK_QUERIES.map((q) => (
              <Button key={q} size="small" type="dashed" onClick={() => setFilter("q", q)}>{q}</Button>
            ))}
            <Text type="secondary" style={{ fontSize: 12, marginLeft: "auto" }}>
              {favoritesView ? "收藏仅保存在当前浏览器。" : "仅展示官方披露薪资。"}
            </Text>
          </Flex>
        </Card>

        <Spin spinning={loading}>
          <Space direction="vertical" size={12} style={{ width: "100%", minHeight: 200 }}>
            {error && (
              <Card>
                <Empty description={`暂时没连上数据：${error}`}>
                  <Button type="primary" onClick={() => setPage((p) => p)}>重新连接</Button>
                </Empty>
              </Card>
            )}

            {!error && result?.jobs.length === 0 && (
              <Card>
                <Empty
                  description={
                    favoritesView && favorites.size === 0
                      ? "点击岗位右上角的收藏按钮，把想投的机会收在这里。"
                      : "这一组条件，暂时没有匹配岗位。试试放宽学历、地点或状态筛选。"
                  }
                >
                  <Space>
                    {favoritesView && favorites.size === 0 ? (
                      <Button type="primary" onClick={() => onSwitchView("jobs")}>去发现岗位</Button>
                    ) : (
                      <>
                        <Button onClick={onReset}>清除筛选</Button>
                        <Button type="primary" onClick={() => onSwitchView("companies")}>查看企业目录</Button>
                      </>
                    )}
                  </Space>
                </Empty>
              </Card>
            )}

            {result?.jobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                company={meta.companies.find((c) => c.id === job.companyId)}
                categories={meta.categories}
                saved={favorites.has(job.id)}
                onToggleSave={onToggleSave}
                onOpenDetail={onOpenDetail}
              />
            ))}
          </Space>
        </Spin>

        {result && result.total > 0 && (
          <Flex justify="flex-end" style={{ marginTop: 18 }}>
            <Pagination
              current={page}
              total={result.total}
              pageSize={pageSize}
              pageSizeOptions={[20, 50, 100]}
              showSizeChanger
              showTotal={(total, range) => `${range[0]}–${range[1]} / ${total} 个岗位`}
              onChange={(nextPage, nextSize) => {
                setPage(nextPage);
                setPageSize(nextSize);
                scrollToList();
              }}
            />
          </Flex>
        )}
      </Col>
    </Row>
  );
}
