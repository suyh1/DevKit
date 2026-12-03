# 迁移涉及的项目术语

| 名称 | 在 DevKit 中的含义 | 对应实现 |
| --- | --- | --- |
| 原生工作台 | 本机进制、Base64、URL、Unicode 四款文本工具的入口 | `rust/native-workbench`；`src/main.tsx` 是保留的网页源码对照，不是桌面入口 |
| 共享门户 | 已获授权的访客在浏览器中使用主机开放的栏目 | 原版 `src/project-portal.tsx`、`server/project-host.mjs` |
| 独立服务 | 单独启动的 Node.js 24+ 共享门户服务 | `server/start.mjs`；开发用 Rust 验证入口在 `rust/app` |
| 远端管理助手 | DevKit 通过已有 SSH 连接部署到目标主机的管理程序 | 原版 `server/ssh-workspace-agent.mjs` 与 `rust/ssh-agent` |
| 计算缓存签名 | 依据经纬度模式、计算输入与选项生成的 JSON 字符串 | `geo_config_rs::port::geo_signature` |
| 剪贴板协议 | 桌面 VNC、网页 VNC 和网页 RDP 使用的三组大小规则 | `devkit_clipboard_formats` |
