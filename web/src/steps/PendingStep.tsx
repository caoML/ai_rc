import { Button, Card, Result } from "antd";

/** 尚未迁移到 React 的步骤：先指向保留的旧页面，保证流程不中断 */
export function PendingStep({ title }: { title: string }) {
  return (
    <Card>
      <Result
        status="info"
        title={`${title}：还没迁到 React`}
        subTitle="这一步仍在旧版单页里，功能完整可用。确认新版样式方向后再逐步迁移。"
        extra={
          <Button type="primary" href="/legacy.html">
            打开旧版页面
          </Button>
        }
      />
    </Card>
  );
}
