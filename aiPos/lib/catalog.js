const entries = [
  ['tencent', '腾讯', 'https://join.qq.com/', '#eaf3ff', '腾讯校招官网；独立于社招接口'],
  ['bytedance', '字节跳动', 'https://jobs.bytedance.com/campus/', '#e8f8f5', '已检查官网；查询接口有签名限制，暂不自动采集'],
  ['alibaba', '阿里巴巴', 'https://talent-holding.alibaba.com/campus/home', '#fff1df', '集团校招入口；各业务招聘项目需分别核验'],
  ['baidu', '百度', 'https://talent.baidu.com/', '#edf0ff', '招聘总入口；校招项目与社招需分别核验'],
  ['meituan', '美团', 'https://zhaopin.meituan.com/web/campus', '#fff6cd', '校招官网；接口待核验'],
  ['jd', '京东', 'https://campus.jd.com/', '#ffecec', '校招入口；接口待核验'],
  ['ant', '蚂蚁集团', 'https://talent.antgroup.com/campus', '#e7f6ff', '校招入口；接口待核验'],
  ['netease', '网易', 'https://campus.163.com/', '#fff0ed', '已检查公开页面，当前返回验证页；暂不自动采集'],
  ['kuaishou', '快手', 'https://campus.kuaishou.cn/', '#fff1e6', '校招入口；接口待核验'],
  ['xiaomi', '小米', 'https://hr.xiaomi.com/campus', '#fff0e5', '校招入口；接口待核验'],
  ['pdd', '拼多多', 'https://careers.pddglobalhr.com/campus/', '#ffeaea', '校招入口；接口待核验'],
  ['didi', '滴滴', 'https://careers.didiglobal.com/', '#fff1df', '招聘入口待复核，暂无自动数据'],
  ['trip', '携程', 'https://careers.trip.com/', '#e9f1ff', '招聘入口待复核，暂无自动数据'],
  ['bilibili', '哔哩哔哩', 'https://jobs.bilibili.com/', '#eaf7fc', '招聘入口待复核，暂无自动数据'],
  ['xiaohongshu', '小红书', 'https://campus.xiaohongshu.com/', '#fff0f2', '校招入口；接口待核验'],
  ['huawei', '华为', 'https://career.huawei.com/', '#ffeded', '招聘入口；接口待核验'],
  ['dji', '大疆', 'https://we.dji.com/zh-CN/campus', '#edf3f5', '校招入口；接口待核验'],
  ['iflytek', '科大讯飞', 'https://campus.iflytek.com/', '#e8f2ff', '校招入口；接口待核验'],
  ['sensetime', '商汤科技', 'https://www.sensetime.com/cn/careers', '#fff0e9', '官方招聘入口；项目有效性待核验'],
  ['minimax', 'MiniMax', 'https://www.minimax.io/careers', '#fff1eb', '已检查官方招聘页面；支持查看校招入口，暂无岗位 API 接入'],
  ['zhipu', '智谱', 'https://www.zhipuai.cn/', '#edf2ff', '仅收录公司官网，校招入口尚待核验'],
  ['moonshot', '月之暗面', 'https://www.moonshot.cn/', '#eeedf7', '仅收录公司官网，校招入口尚待核验'],
  ['360', '三六零', 'https://www.360.cn/', '#edfaed', '仅收录公司官网，校招入口尚待核验'],
  ['sohu', '搜狐', 'https://www.sohu.com/', '#fff4df', '仅收录公司官网，校招入口尚待核验'],
  ['weibo', '微博', 'https://weibo.com/', '#fff0df', '仅收录公司官网，校招入口尚待核验'],
  ['vipshop', '唯品会', 'https://www.vip.com/', '#ffedf5', '仅收录公司官网，校招入口尚待核验'],
  ['zhihu', '知乎', 'https://www.zhihu.com/', '#eaf1ff', '仅收录公司官网，校招入口尚待核验'],
  ['databricks', 'Databricks', 'https://www.databricks.com/company/careers', '#ffefea', '公开 Greenhouse API；海外岗位，需自行核对工作许可', 'databricks'],
  ['stripe', 'Stripe', 'https://stripe.com/jobs', '#eeedff', '公开 Greenhouse API；海外岗位，需自行核对工作许可', 'stripe'],
  ['figma', 'Figma', 'https://www.figma.com/careers/', '#f5ebff', '公开 Greenhouse API；海外岗位，需自行核对工作许可', 'figma']
];

const domesticSources = {
  tencent: { adapter: 'tencent', endpoint: 'https://join.qq.com/api/v1/position/searchPosition', note: '官网校招 / 学生实习项目逐页全量读取，再获取 AI 技术岗位详情；无关键词或固定条数限制' },
  bytedance: { adapter: 'bytedance', endpoint: 'https://jobs.bytedance.com/api/v1/search/job/posts', note: '正常 Chrome 遍历校招门户所有公开分页；校招 / 学生实习，无关键词限制；需要本机 Chrome' },
  netease: { adapter: 'netease', endpoint: 'https://campus.163.com/api/campuspc/position/getJobList', note: '官网导航中的互联网、互娱、雷火、AI 实习专项及日常实习；逐项目逐页读取全部公开岗位' }
};

export const companies = entries.map(([id, name, careerUrl, color, note, board]) => ({
  id, name, careerUrl, color, note,
  region: board ? 'global' : 'china',
  adapter: board ? 'greenhouse' : 'manual',
  board: board || null,
  endpoint: board ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true` : null,
  sourceDocumentation: board ? 'https://developers.greenhouse.io/job-board.html' : null,
  ...domesticSources[id]
}));

export const categories = [
  { id: 'research', name: '算法与研究', description: '大模型 · NLP · CV · 机器学习' },
  { id: 'application', name: 'AI 应用开发', description: 'Agent · RAG · AI 工程' },
  { id: 'infrastructure', name: 'AI 基础设施', description: '训练平台 · 推理优化 · AI Infra' }
];

export const companyById = new Map(companies.map(company => [company.id, company]));
