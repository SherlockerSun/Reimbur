# Reimbur · Windows

Windows 10/11 x64 版本，使用 Electron、SQLite（WASM）、PDF.js 构建。

## 功能

- 出差报销、计日报销、抵扣报销自动保存到本地 SQLite。
- 首页统计报销天数、报销总额、发票总额和发票数量，并展示月度与审批状态图表。
- 出差支持多人、补助、火车、飞机、打车和住宿；住宿按晚数计算。
- 日历点击或拖动多选日期，回扫可撤销。
- PDF/图片在应用内预览、缩放、拖动、复制和下载。
- 报销清单支持导入、编辑、复制、上传、删除和 XLSX 导出。
- 费用明细与报销清单支持批量选择、变更报销人和批量删除；附件悬浮显示首屏缩略图。
- 报销清单和费用明细默认每页 5 条，可选择或输入每页数量。
- 报销页和记录右键菜单的「导入发票」共用弹窗。可选择或输入报销人，批量选取 PDF 后可排序和移除，确认后才识别、生成费用行并保存。
- 支持导出发票 ZIP，以及每页两张的打印 DOCX。出差报销单和报销单附件排在发票之前，行程单自动裁切底部空白，火车票重复打印两次。
- 侧栏「常用工具」可批量将发票图片转为 PDF、将 PDF 转为 Word、重命名发票、合并 Reimbur 导出的打印文档或报销清单，也可从 PDF 和图片生成打印文档和报销清单，或向现有 Word 文档追加发票。每项工具在独立弹窗中操作，文件可排序，结果另存到指定位置。
- 合并打印文档时，按附件顺序连续排版，每页上下各一张。追加发票时，优先填满 Reimbur 打印文档末页的下半页，普通 Word 文档从新页追加。
- 「PDF转WORD」支持每份 PDF 单独输出一份 `.docx`。默认按原顺序保存整页外观。选「提取文字」可将 PDF 自带的文字转成可编辑段落，扫描页以图片保留。
- 设置默认报销人、部门、出差事由、补助及餐补单价和附件命名格式。

## 数据目录

默认使用 Electron 用户数据目录中的 `reimbur.sqlite3` 和 `Attachments/`。实际路径可在“设置 → 数据与存储”查看并打开。备份前请退出软件，然后复制整个数据目录。

## 开发与打包

```bash
npm install
npm run verify
npm run pack:win
```

在 macOS/Linux 上交叉构建 Windows 安装包时，如 GitHub 下载不稳定，可设置镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm run pack:win
```

当前版本将生成 `../dist/Reimbur-3.0.0-Windows-x64-Setup.exe`。指定版本号的方法见[打包说明文档](../Resources/打包说明文档.md#将-windows-版改为指定版本)。
