# 测试目录隔离

`test/support/home.js` 的 isolateHome 同时设置 HOME 和 USERPROFILE，断言 os.homedir() 指向临时目录，再允许集成测试启动插件。返回函数恢复两个变量原来的值或不存在状态。Node 测试文件各自独立进程，文件内保持默认顺序执行；不可将使用进程环境变量的用例改成并发执行。

`test/apply.test.js` 各用例使用独立临时主目录，隔离 settings、mapping、presets、relay.lock 等存储。`test/env.test.js` 全文件也使用临时主目录，避免无效配置回退真实 HOME。

环境功能仅支持 macOS / Linux。Windows 上离线测试模拟 macOS 控制器时，在工作盘创建临时目录并传入该盘根目录相对的 POSIX 形式路径，使配置校验与 Windows 文件访问指向相同目录；用例结束删除目录，不改变生产环境支持范围。

DSH 正常调试使用真实主目录，不要求切换临时 HOME。只改 HOME 在 Windows 测试中不起作用，而在采用 HOME 的系统上可以生效，这是调试与本次测试表现不同的原因。

验证：`node --test test/home-isolation.test.js test/apply.test.js test/env.test.js`；完整验证使用 `pnpm test` 与 `pnpm check`。
