# Rivulet Canvas

[English README](README.en.md)

Rivulet Canvas 是一个本地运行的交互画布。你可以在 DeepSeek Harness 的对话中生成图表、流程图和参数实验，拖动控件观察结果，也可以打开独立画布继续查看和编辑。

**1.0.9 更新：** 新增**组合图形（composition）**：在 intent 中用一份声明式 `composition` 描述整幅图——布局容器、`map`/`repeat` 重复、锚点与连接线、`define`/`use` 组件，以及 `matrix`、`tensor`、`vector_space`、`layer_stack`、`operator_flow`、`matrix_relation` 六个标准库组件。它和普通图形走同一编译器与渲染器（没有专用渲染分支），支持真实数值色标与固定种子的 illustrative 数据；改动源/目标数量、形状或方向会自动重排。示例见 [docs/COMPOSING-DIAGRAMS.md](docs/COMPOSING-DIAGRAMS.md) 与 `examples/compositions/`，完整语言参考见 [composition.md](skills/rivulet-canvas/references/composition.md)。

**1.0.8 更新：** 创建画布后默认继续正常回答。内嵌控件提交会检查范围、步长、枚举和计算变量权限，并使用绑定 DSH SessionId 与文档 ID 的短期访问凭据（凭据不来自宿主背书的会话身份，见 [DSH 集成说明](docs/DSH-1.0.8.md)）。画布显示在 DSH 回合末尾，避免随工作详情折叠；重复安装不会产生重复插件注册，并可使用回滚脚本恢复已保留的旧版本。

## 快速安装 · DSH 插件页面

1. 打开 DSH 的「插件」，点击「添加插件」。
2. 将下面的 GitHub 地址完整粘贴到输入框，点击「安装」。
3. 按 DSH 提示启用插件，重启 DSH Web 后，在新对话中输入「使用 Rivulet Canvas 创建一个咖啡店盈亏平衡交互图」。

```text
https://github.com/ruohuawang/rivulet-canvas.git#path:/packages/adapter-deepseek/plugin
```

地址中的 `path:` 指向仓库内的 DSH 插件目录。请保留整个地址。安装需要能够访问 GitHub，以及 DSH 可用的 pnpm。

也可以在 PowerShell 中用官方插件命令安装同一 Git 地址（`<name>` 为目标 profile，通常为 `web`）：

```powershell
dsh plugin --profile <name> add "https://github.com/ruohuawang/rivulet-canvas.git#path:/packages/adapter-deepseek/plugin"
```

若 pnpm 阻止 Git 插件的 `prepare` 构建脚本，按 DSH 输出的提示将精确键名加入该 profile 的 `pnpm-workspace.yaml` 的 `allowBuilds`，然后重新执行上面的命令。若提示版本不兼容，请按 DSH 输出的 `allow-version` 命令确认风险后重试。

直接安装插件可在 DSH 中使用画布工具和回合末尾的内嵌画布。需要独立工作区链接及共享后台服务时，请使用下方 Windows 完整安装流程。

## 在 DSH 回答中直接使用画布

1.0.5 支持用 `canvas_create_intent` 的 `intent.drawing` 描述两类图。用 `mapping` 提供两侧空间、映射、向量与注释，或用 `weighted_flow` 提供输入、角色、计算步骤、标签与示例分数。画布自动生成图形和布局，调整分数时连线和柱图同步更新。内联绘图成功后默认继续正常回答。需要明确结束回合时传入 `finishTurn: true`。需要其他后续工作时可传入 `continueAfterCreate: true`，两者不能同时为真。

下面是国债收益率期限结构的实际对话截图。回答先解释如何观察短端斜率和衰减速度，交互曲线与滑块直接显示在回答下方。点击标题旁的「独立画布」可以进入工作区继续查看和编辑。

![DSH 对话回答中嵌入的国债收益率期限结构画布](docs/examples/dsh-inline-treasury.png)

拖动参数滑块可以观察曲线形状的变化。截图使用模型假设值，适合探索期限结构的变化规律。

从 1.0.4 开始，画布可以按顺序组合文字、数学公式和矢量示意图。图中可使用曲线、箭头、文字以及曲面网格。查看[组合图形指南](docs/COMPOSING-DIAGRAMS.md)和[权重空间映射示例](examples/conceptual-weight-function.intent.json)。

1.0.5 收敛了新建画布的对话流程。成功创建内联画布后，工具结果会明确标记流程已完成，并且不会再提示导出或外部预览。校验失败时会提供具体字段诊断，供一次定向修正。

## 看看它能做什么

以下截图展示独立画布中的更多示例，可以打开工作区继续调整和编辑。

### 国债收益率期限结构

用 Nelson–Siegel 模型观察不同期限的假设收益率。调整斜率和衰减参数，图表与 2 年期、10 年期收益率及利差会随之更新。这里使用模型假设值，便于理解曲线形态。

![国债收益率期限结构画布](docs/examples/treasury.jpg)

### 梯度下降实验

在二次损失函数上调整学习率、初始位置和迭代次数，观察收敛与震荡。截图中的学习率为 0.1，最终损失约为 0.046。

![梯度下降实验画布](docs/examples/gradient.jpg)

### 电商订单履约

从支付确认到仓库拣货和物流发货，用连线呈现订单的处理顺序。节点可以继续编辑，适合在讨论流程时补充环节。

![电商订单履约流程画布](docs/examples/orders.jpg)

## Windows 安装

1. 准备 Node.js 20.19 或更高版本、pnpm 和 DeepSeek Harness 0.3.0-rc.5 或更高版本。打开 PowerShell，分别运行 `node --version`、`npm --version` 和 `dsh --version`，确认命令可用。
2. 打开 [Verify canvas 构建列表](https://github.com/ruohuawang/rivulet-canvas/actions/workflows/verify.yml)，选择最近一次成功的运行。在 Artifacts 下载 `rivulet-canvas-v1.0.9`（文件 `rivulet-canvas-v1.0.9.zip`）。
3. 将 ZIP **全部直接解压**到固定目录：这是扁平 ZIP，`Install-RivuletCanvas.cmd`、cli.mjs、`plugin/`、`skills/` 都在根目录，不要再套一层 `rivulet-canvas/` 子目录。找到 `Install-RivuletCanvas.cmd` 和 `README-安装使用.md`，保留发行目录里的全部文件。
4. 关闭旧的 DSH Web 窗口，双击 `Install-RivuletCanvas.cmd` 安装插件。安装器通过 `dsh plugin --profile web add <tarball>` 注册打包后的 `plugin/`，并启动本地服务。安装完成后运行 `Open-Host-RivuletCanvas.cmd`，打开加载画布插件的 DSH Web。

也可以在解压目录手动执行插件命令（`<name>` 通常为 `web`）：

```powershell
dsh plugin --profile <name> add "$PWD\plugin"
```

如果安装窗口很快关闭，可以在解压目录打开 PowerShell，运行 `node .\install.mjs .` 查看完整错误输出（包括 pnpm 缺失和 `allow-version` 处理建议）。更多说明见 [安装使用指南](docs/安装使用.md)。

### 确认插件和版本

在 PowerShell 运行 `dsh plugin --profile web list`，查找 `rivulet-canvas-dsh-plugin`。插件安装在 DSH 的 Web 配置中。安装后重新启动 DSH Web，在「插件」的已安装列表中搜索 `Rivulet Canvas`。新版插件名称会带有版本号，独立画布首页也会显示版本。若仍看到旧名称，请检查是否重新安装了更新后的发行包，并确认启动的是 `web` 配置。

源码中的产品版本由 [release.json](release.json) 维护。构建时会将版本写入插件元数据、命令行和画布界面。文档协议版本和画布修订号各自独立。

### 重复安装、卸载与回滚

- **重复安装：** 再次运行 `Install-RivuletCanvas.cmd` 是幂等的。相同版本的包不会重复注册，也不会覆盖你在 profile 中的其他配置；升级时旧版 tarball 会保留为恢复点，未引用的旧摘要包会被安全清理。
- **卸载：** 运行 `Uninstall-RivuletCanvas.cmd`（或 `node uninstall.mjs [cli.mjs]`），等价于执行 `dsh plugin --profile web remove rivulet-canvas-dsh-plugin` 并停止本地服务。已有画布数据与保留的恢复点不会被删除。
- **回滚：** 运行 `Rollback-RivuletCanvas.cmd` 恢复上一个保留的版本；可用 `Rollback-RivuletCanvas.cmd --list` 查看恢复点，或用 `--version <版本>` 指定版本。该脚本通过 `dsh plugin --profile <name> add <tarball>` 恢复，无需手动拼装嵌套 ZIP。亦可直接运行 `dsh plugin --profile <name> add "$env:USERPROFILE\.rivulet-canvas\packages\rivulet-canvas-<digest>.tgz"`。

## 在对话里使用

打开 DSH Web，选择工作区，在输入框描述你想观察的内容。可以从下面的提示词开始。

**收益率曲线**

> 使用 Rivulet Canvas 创建 Nelson–Siegel 假设收益率曲线，在对话中展示。保留水平、斜率、曲率和衰减滑块，显示 2 年期、10 年期收益率及利差。

**梯度下降**

> 使用 Rivulet Canvas 创建一个梯度下降交互实验，设损失函数为 f(x)=x²。在对话中展示迭代轨迹和最终损失，提供学习率滑块，观察收敛和震荡。

**订单流程**

> 用 Rivulet Canvas 画一个电商订单履约流程。从订单支付到仓库拣货，再到物流发货。每一步写上对应的处理事项，在对话中展示画布。

画布出现后可以拖动滑块。点击「独立画布」可进入工作区。需要分享时可以复制画布链接。便携链接包含画布内容，发送前请检查其中的信息。

## 从源码构建

需要 Node.js 20.19 或更高版本，以及 Corepack。

```bash
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm test
corepack pnpm build:distribution
corepack pnpm package:distribution
```

发行目录位于 `dist/rivulet-canvas/`。源码构建无需访问私有设计资料。维护者可以按需初始化 `design-lab` 子模块，访问权限由私有仓库单独控制。

项目提供 CLI、MCP 服务和 Agent Skill，适用于支持这些接口的宿主。更多用法见 [快速上手](docs/USER_QUICKSTART.md)。

## 许可证

项目许可证见 [LICENSE](LICENSE)，第三方依赖声明见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
