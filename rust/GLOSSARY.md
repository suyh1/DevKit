# 迁移涉及的项目术语

| 名称 | 在 DevKit 中的含义 | 对应实现 |
| --- | --- | --- |
| 工作台 | 本机桌面工具的入口，含总览、输入、选项和结果 | 原版 `src/main.tsx` |
| 共享门户 | 已获授权的访客在浏览器中使用主机开放的栏目 | 原版 `src/project-portal.tsx`、`server/project-host.mjs` |
| 独立服务 | 不启动桌面窗口也能提供共享门户的宿主程序 | 原版 `server/start.mjs`。迁移验证入口在 `rust/app` |
| 远端管理助手 | DevKit 通过已有 SSH 连接部署到目标主机的管理程序 | 原版 `server/ssh-workspace-agent.mjs` 与 `rust/ssh-agent` |
| 计算缓存签名 | 依据经纬度模式、计算输入与选项生成的 JSON 字符串 | `geo_config_rs::port::geo_signature` |
| 剪贴板协议 | 桌面 VNC、网页 VNC 和网页 RDP 使用的三组大小规则 | `devkit_clipboard_formats` |
