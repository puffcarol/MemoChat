# MOSS-Image 提示词规则（仅 `moss-t2i`）

只适用于 `moss-t2i`，不要套到 `qwen-t2i` / `qwen-i2i` / `qwen-edit`（那些用 schema 里的默认参数与短提示词）。

## JSON Layout

顶层字段：`summary`（`caption` 必填；`meta` / `canvas`: `single|multi_panel|collage` / `palette` 可选）、
`items`（扁平数组）、`bbox_coord_space: "abs_centralized"`、`bbox_format: "yxyx"`。
item：`label` 只用 `object` / `character` / `text`；`caption`、`bbox: [y1,x1,y2,x2]`（画布中心为原点、绝对像素）；
`label="text"` 时 `text` 必填（写准确字形与 `\n`）；`tags` / `palette` 可选。

草稿用左上角 `xyxy` 像素，编译：`[y1-H/2, x1-W/2, y2-H/2, x2-W/2]`（例：1024×1024 的 `[128,64,896,192]` → `[-448,-384,-320,384]`）。
成品 prompt 不带宽高，生成尺寸必须等于编译画布：默认 9:16 / 2.0MP → 1088×1936；换尺寸二选一：
`--set megapixels=1.5`（→944×1680）或改图里节点 `6` 的 `width=944,height=1648`（覆盖节点 19 的链接）。

最小示例（1024×1024 草稿）：

```json
{"width":1024,"height":1024,"bbox_coord_space":"abs","bbox_format":"xyxy",
 "summary":{"caption":"A minimalist travel poster, cream background, blue mountain.","canvas":"single"},
 "items":[{"label":"text","caption":"Large dark-blue uppercase title centered at top.","text":"EXPLORE","bbox":[128,64,896,192]},
          {"label":"object","caption":"A flat blue mountain in the lower center.","bbox":[256,512,768,960]}]}
```

## 文字 / 倾斜 / 密度

- 分隔符写进 `text`（如 `壹 · 青龙 · 东`）；避免一排连续阿拉伯编号（模型会续写多出 `02`）；文字框留足高度（字形只占 60–80%）；caption 不要以 `The word ...` 开头。
- 没有 rotation 字段：整体倾斜写 `slanted upward about 15 degrees`（实际约 19°，中文约 14°）；轻微斜体写 `italic`；保持水平就别出现 `italic/slanted/tilted/skewed/oblique`。精确角度要后期合成。
- 文本编码器 4096 tokens 静默截断：高保真 ≤36 items / ≤3200 tokens；40–48 项会随机漏 1 件、重复 2–4 件。
- item 顺序 ≈ 图层顺序（先背景后前景）；bbox 是软摆放提示，允许重叠。
- 提交前：`json.loads` 通过（API 导出偶发丢花括号）；`bbox` 在 `±W/2, ±H/2` 内且 `y1<y2, x1<x2`；`summary.caption` 非空；尺寸与编译画布一致。

工作流资产：`workflows/moss_image_t2i.api.json`（注册为 `moss-t2i`）；参数白名单以 `workflows/moss_image_t2i.schema.json` 为准。
