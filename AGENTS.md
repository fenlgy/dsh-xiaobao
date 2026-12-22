# 项目协作约定

## 推送到远程前必须提升版本号

每次 `git push` 到远程之前都必须变更版本号，不能把同一版本号重复推到远程。

- 默认提升 patch：`0.1.1` → `0.1.2`；有新增功能用 minor，有破坏性变更用 major。
- 同步修改以下位置，不能只改一处：
  - `package.json` 的 `version`
  - `package-lock.json` 顶层的 `version` 和 `packages[""].version`
  - `README.md` 顶部的「当前版本」
- 版本号变更必须和本次代码/文档改动放在同一个提交里，随本次代码一起推送。不要把版本号单独拖到之后的“发布”提交。
- 已经推送到远程的提交不要通过 amend 或 force-push 改版本号；在下一个提交里提升。
- 推送前运行 `npm test`；修改了 `src/client/**` 时先运行 `npm run build`，并提交重建后的 `client.js`。
