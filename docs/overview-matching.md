# 总览内容匹配清单

总览、工具库和全局搜索只显示已注册且可访问的入口。无插件时可以用名称查找内置工具，例如输入「JSON 格式化」或「时间戳转换」。已安装的插件可以自行声明名称、别名、命令和示例。禁用插件后，命令和相关帮助链接同时移除。

[完整清单、典型输入和预期目标](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/overview-matching.md)随插件维护。语义识别与跨工具推荐由搜索提供方处理。完整场景通过插件仓库的 `npm run test:host` 校验。主程序通过虚构工具检查注册、停用和权限投影，见[开发说明](plugin-development.md)。
