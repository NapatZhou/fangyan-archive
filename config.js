/* 云端连接配置 —— 部署前填入 Supabase 项目信息。
 * 这两个值都是公开可读的（anon key 设计上允许放在前端），
 * 真正的写入权限由 Supabase 的登录账号与行级安全策略控制。
 */
window.CORPUS_CONFIG = {
  // 两个值都在项目 Connect 弹窗或 Settings → API Keys 里复制。
  // 推荐用 Publishable key（sb_publishable_...），旧版 anon public key（eyJ...）也可用。
  supabaseUrl: 'https://rndcrvuojepkfdsfrwmr.supabase.co',
  supabaseAnonKey: 'sb_publishable_WILyxdwgRqjALC9QMNEgeQ_nHUl4OXO',

  // 可选：AI 音标草稿接口。未配置时界面上的“AI 音标”按钮保持禁用。
  aiEndpoint: ''
};
