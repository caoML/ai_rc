import { Alert, App as AntApp, Badge, Button, Flex, Layout, Menu, Spin, Typography } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api/client";
import { DEFAULT_FILTERS, type Filters, type Meta } from "./api/types";
import { JobDetailDrawer } from "./components/JobDetailDrawer";
import { GuideModal } from "./components/GuideModal";
import { MaintenanceModal } from "./components/MaintenanceModal";
import { useFavorites } from "./lib/useFavorites";
import { CompaniesView } from "./views/CompaniesView";
import { JobsView } from "./views/JobsView";
import { MatchingView } from "./views/MatchingView";

const { Header, Content, Footer } = Layout;
const { Text } = Typography;

type View = "jobs" | "matching" | "companies" | "favorites";
const VIEWS: View[] = ["jobs", "matching", "companies", "favorites"];

function readParams() {
  const params = new URLSearchParams(location.search);
  const view = params.get("view");
  const filters: Filters = {
    ...DEFAULT_FILTERS,
    q: params.get("q") || "",
    category: params.get("category") || "",
    type: params.get("type") || "",
    degree: params.get("degree") || "",
    year: params.get("year") || "",
    city: params.get("city") || "",
    region: params.get("region") || "",
    company: params.get("company") || "",
    status: params.has("status") ? (params.get("status") as string) : "open",
    includeUnknown: params.get("includeUnknown") !== "false",
    sort: (params.get("sort") as Filters["sort"]) || "verified",
  };
  return { view: VIEWS.includes(view as View) ? (view as View) : "jobs", filters };
}

export default function App() {
  const { message } = AntApp.useApp();
  const initial = useMemo(readParams, []);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [fatal, setFatal] = useState("");
  const [view, setView] = useState<View>(initial.view);
  const [filters, setFilters] = useState<Filters>(initial.filters);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [maintenance, setMaintenance] = useState(false);
  const [guide, setGuide] = useState(false);

  const warn = useCallback((text: string) => message.warning(text), [message]);
  const { favorites, toggle } = useFavorites(warn);

  const loadMeta = useCallback(async () => {
    try {
      setMeta(await api<Meta>("/api/meta"));
    } catch (e) {
      setFatal((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  // 同步进行中每 2.5 秒刷新一次元数据，让进度和岗位数自己走
  useEffect(() => {
    if (!meta?.sync.running) return;
    const timer = setInterval(() => { void loadMeta(); }, 2500);
    return () => clearInterval(timer);
  }, [meta?.sync.running, loadMeta]);

  // 筛选条件写回地址栏，刷新和分享都能还原
  useEffect(() => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (key === "status" || key === "includeUnknown" || value) params.set(key, String(value));
    }
    if (view !== "jobs") params.set("view", view);
    history.replaceState(null, "", `${location.pathname}?${params}`);
  }, [filters, view]);

  const setFilter = useCallback(<K extends keyof Filters>(key: K, value: Filters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }, []);

  const reset = useCallback(() => setFilters({ ...DEFAULT_FILTERS }), []);

  return (
    <Layout style={{ minHeight: "100vh", background: "#f5f6fa" }}>
      <Header
        style={{
          position: "sticky", top: 0, zIndex: 10, display: "flex", alignItems: "center",
          gap: 24, padding: "0 24px", background: "#fff", borderBottom: "1px solid #e6e8ef",
        }}
      >
        <Flex align="center" gap={8} style={{ flex: "none" }}>
          <img src="/favicon.svg" width={30} height={30} alt="" />
          <Text strong style={{ fontSize: 16 }}>AI POS</Text>
          <Text type="secondary" style={{ fontSize: 13 }}>/ 校招雷达</Text>
        </Flex>

        <Menu
          mode="horizontal"
          selectedKeys={[view]}
          onClick={({ key }) => setView(key as View)}
          style={{ flex: 1, minWidth: 0, borderBottom: "none" }}
          items={[
            { key: "jobs", label: "岗位广场" },
            { key: "matching", label: "经历匹配" },
            { key: "companies", label: `企业目录 ${meta?.stats.companies ?? ""}` },
            {
              key: "favorites",
              label: <Badge count={favorites.size} size="small" offset={[8, -2]}>我的收藏</Badge>,
            },
          ]}
        />

        <Button onClick={() => setMaintenance(true)}>数据维护</Button>
      </Header>

      <Content style={{ maxWidth: 1400, width: "100%", margin: "0 auto", padding: "24px 20px 60px" }}>
        {fatal && (
          <Alert type="error" showIcon message="服务暂时没有响应" description={fatal}
            action={<Button size="small" onClick={() => location.reload()}>重新连接</Button>} />
        )}

        {!fatal && !meta && (
          <Flex justify="center" style={{ padding: "80px 0" }}><Spin size="large" tip="读取已核验的官方岗位数据…" /></Flex>
        )}

        {meta && (view === "jobs" || view === "favorites") && (
          <JobsView
            meta={meta}
            filters={filters}
            setFilter={setFilter}
            onReset={reset}
            favoritesView={view === "favorites"}
            favorites={favorites}
            onToggleSave={toggle}
            onOpenDetail={setDetailId}
            onSwitchView={(next) => setView(next as View)}
          />
        )}

        {meta && view === "matching" && (
          <MatchingView
            meta={meta}
            favorites={favorites}
            onToggleSave={toggle}
            onOpenDetail={setDetailId}
          />
        )}

        {meta && view === "companies" && (
          <CompaniesView
            meta={meta}
            onPickCompany={(companyId) => {
              setFilters({ ...DEFAULT_FILTERS, company: companyId });
              setView("jobs");
            }}
            onOpenMaintenance={() => setMaintenance(true)}
          />
        )}

        {meta && (
          <JobDetailDrawer
            jobId={detailId}
            companies={meta.companies}
            categories={meta.categories}
            onClose={() => setDetailId(null)}
          />
        )}

        {meta && (
          <MaintenanceModal
            open={maintenance}
            meta={meta}
            onClose={() => setMaintenance(false)}
            onChanged={() => { void loadMeta(); }}
          />
        )}

        <GuideModal open={guide} onClose={() => setGuide(false)} />
      </Content>

      <Footer style={{ textAlign: "center", background: "transparent" }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          AI POS · 为你的第一步，少一点信息差。信息以企业官网为准 · 不提供付费内推
        </Text>
        <Button type="link" size="small" onClick={() => setGuide(true)}>使用说明</Button>
      </Footer>
    </Layout>
  );
}
