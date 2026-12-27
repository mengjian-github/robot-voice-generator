# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-27 · 修复本地机器人语音合成在无设备语音时的渲染失败和不同文案同音问题，只改语音准备脚本的目录解析和摘要调用，保留本地英语合成引擎、锁定依赖与许可文件，构建仅复制核对过的本机资源，编辑后清旧试听与下载，结果与 WAV 一致，保留站内统计、现有锚点、登录支付与免费使用，保留正常预览、质检与自动上线。 — owner's words: "承接本次构建错误，只纠正语音准备脚本的目录解析和摘要调用，校验值和原始许可保留。" — examples, not rules: Cold rain fell at noon.; Warm sand rose at dusk. — why: 承接本次构建错误做针对性修复，同时保持站点既有功能与资源不变。 (from owner)
- 2026-12-27 · 此站保留本地英语合成引擎、锁定的依赖与许可文件，构建只复制核对过的本机资源，不引入云端或其他合成方式。 — owner's words: "保留本地英语合成引擎、锁定依赖及许可文件，构建仅复制核对过的本机资源" — why: 无设备语音渲染失败需在本地引擎内修复，同时保持依赖锁定与许可合规、构建产物可控。 (from owner)
- 2026-12-27 · 保留站内统计、现有锚点、登录支付与免费使用不动，只修复语音渲染相关缺陷。 — owner's words: "保留站内统计、现有锚点、登录支付与免费使用" — why: 本轮只处理渲染与音频问题，站点其他既有功能保持原样。 (from owner)
- 2026-12-27 · 用两句不同文案验证试听和下载各自可辨且不同，并检查手机登录失败态下菜单仍可用。 — owner's words: "验 Cold rain fell at noon. 和 Warm sand rose at dusk. 的试听和下载，各自可辨且不同，手机登录失败态仍可使用菜单。" — examples, not rules: Cold rain fell at noon.; Warm sand rose at dusk. — why: 确认修复后的输出真实区分文案且移动端降级状态不破坏导航。 (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-24 · Robot Voice Generator 设计契约已通过 check_design 并被保留（方向「载波台」：深墨 #13161B + 琥珀 #F0A128，展示字体 Archivo）；首页首屏草稿已存档并通过 self_check，但 render_draft 因 owner_browser_unavailable 无法出图——后续 build/QA 需以存档草稿为准，勿重画。 — why: 站长云浏览器本月额度用尽（与竞品拆解同一原因），渲染与环境无关，重试也会失败；契约即本阶段交付。 (from run_a22c78bf-228-design)

## Lessons
_(none yet)_
