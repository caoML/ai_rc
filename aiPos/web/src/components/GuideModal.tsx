import { Collapse, Modal, Typography } from "antd";

const { Paragraph, Text } = Typography;

interface Props {
  open: boolean;
  onClose: () => void;
}

/** 数据透明度说明：岗位状态口径、资格提取方式、薪资来源等，内容与旧版一致 */
export function GuideModal({ open, onClose }: Props) {
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={760} title="数据透明，才有用。">
      <Collapse
        defaultActiveKey={["what", "status"]}
        items={[
          {
            key: "what",
            label: "这个 MVP 做了什么？",
            children: (
              <Paragraph>
                30 家企业目录、腾讯与网易官方 API、字节官网正常浏览器 API，以及 3 个 Greenhouse 公开 API、
                AI 校招与实习岗位筛选、原文详情、官网直达、浏览器本地收藏、CSV 导出，以及密钥保护的人工补录。
              </Paragraph>
            ),
          },
          {
            key: "status",
            label: "怎样理解岗位状态？",
            children: (
              <>
                <Paragraph><Text strong>官网在列：</Text>最近 7 天公开 API 返回该岗位，或维护者确认在列。它不保证剩余名额。</Paragraph>
                <Paragraph><Text strong>待核实：</Text>官网列表未再出现、超过 7 天未核验，或维护者尚未确认。</Paragraph>
                <Paragraph><Text strong>已截止：</Text>明确截止日期已过，或维护者确认关闭。日期按北京时间的当日结束计算。</Paragraph>
              </>
            ),
          },
          {
            key: "qualification",
            label: "资格与 AI 分类怎么来的？",
            children: (
              <Paragraph>
                自动收录要求岗位名称有明确 AI 方向，校招/实习身份来自官网项目字段或明确标题。当前遍历官网公开校招 /
                学生实习全部分页，不再限制前 50 条或大模型 / Agent 关键词。只有完整快照才将缺失岗位标为待核实；
                接口失败保留旧数据，完整性见数据维护。标题识别仍可能漏掉没有明确 AI 名称的岗位。字节通过正常 Chrome
                访问官网读取 API，不生成签名或绕过验证。学历和毕业年份保留提取证据；没有证据不推测。入职年份不等于毕业年份。
                自动记录标为「规则识别」，并非人工核验。
              </Paragraph>
            ),
          },
          {
            key: "salary",
            label: "薪资从哪里来？",
            children: (
              <Paragraph>
                只展示官方岗位原文明确披露的薪资区间和计薪周期，并保留证据与来源。当前已采集的字节、腾讯、网易岗位未发现明确薪资区间，
                因此标注「官方未披露」，不使用论坛传言或估算。日薪、月薪、年薪和币种保持原样，不换算总包；
                官方后续披露或人工补录到原文后会自动识别。
              </Paragraph>
            ),
          },
          {
            key: "domestic",
            label: "为什么国内企业暂未全部自动接入？",
            children: (
              <Paragraph>
                部分公开页面存在签名或验证限制；本站不绕过。目录入口仍有待复核项，会明确标注。
                维护者可核对官方原文后补录，企业是否正在招聘应以官网为准。
              </Paragraph>
            ),
          },
          {
            key: "run",
            label: "如何启动与维护？",
            children: (
              <Paragraph>
                在 <Text code>aiPos</Text> 目录执行 <Text code>npm run web:build</Text> 构建前端，
                再执行 <Text code>npm start</Text>，打开终端显示的地址。使用启动时显示的 <Text code>ADMIN_TOKEN</Text> 进入「数据维护」。
                可通过环境变量设置固定密钥、<Text code>PORT</Text> 和 <Text code>AUTO_SYNC=false</Text>。
                服务默认绑定本机；不要公开维护密钥。
              </Paragraph>
            ),
          },
          {
            key: "data",
            label: "数据在哪里？",
            children: (
              <>
                <Paragraph>
                  岗位与同步日志保存在 <Text code>data/store.json</Text>，重启不丢失。收藏只保存在当前浏览器。
                  定时更新仅在服务运行时执行，不是云端定时任务。共享部署前应加 HTTPS、备份和运行进程管理。
                </Paragraph>
                <Paragraph type="secondary">没有模拟岗位，没有保证薪资，没有自动投递。我们只帮你把信息看清楚。</Paragraph>
              </>
            ),
          },
        ]}
      />
    </Modal>
  );
}
