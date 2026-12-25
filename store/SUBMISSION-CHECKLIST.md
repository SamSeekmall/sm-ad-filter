# SM 净览 上架清单

素材和文案都在本目录：`assets/`（图标、宣传图、截图）、`listing-en.md`、`listing-zh_CN.md`、`privacy-practices.md`。

## 一、上架前必须由你决定或完成

| 事项 | 说明 | 状态 |
| --- | --- | --- |
| 源代码公开方式 | 仓库 `SamSeekmall/sm-ad-filter` 已公开（2026-10-23）。 | 完成 |
| 隐私政策网址 | https://samseekmall.github.io/sm-ad-filter/privacy.html （GitHub Pages，`gh-pages` 分支，由 `store/site/build-site.mjs` 生成）。 | 完成 |
| 支持联系方式 | 邮箱 support@seekmall.ph（Google 群组，转发到 sam@；商店页、隐私政策、网站已改；扩展的反馈页从 0.5.0 起生效，0.4.9 包内仍是 sam@）；问题反馈另可用 GitHub Issues：https://github.com/SamSeekmall/sm-ad-filter/issues 。 | 完成 |
| 主页网址 | https://samseekmall.github.io/sm-ad-filter/ | 完成 |
| Chrome 开发者账号 | sam@seekmall.ph 已注册（发布者 seekmall，已开两步验证，联系邮箱 support@seekmall.ph）。交易者验证未通过，暂按非交易者申报，以后可改回交易者重新验证。 | 完成 |
| Chrome 商店提交 | 0.4.9 商店包（sha256 fdfdab0e…）2026-11-06 提交，2026-11-09 上架：https://chromewebstore.google.com/detail/sm-clean-view/liadfegfkenpoojbgagkllfehacogeco 。填写内容见 `CWS-FILL-SHEET.md`。 | 完成 |
| Chrome 商店更新到 0.5.0 | 在开发者控制台上传新包并提交，步骤见下面第二节“更新 0.5.0”。 | 待办 |
| Edge 合作伙伴中心账号 | 在 Microsoft Partner Center 注册 Edge 扩展开发者，免费，需要你本人完成。 | 待办 |

以上链接已填入 `sm/release.json`，文案里的占位符已替换。

## 二、上传包

### 更新 0.5.0

1. 从 https://github.com/SamSeekmall/sm-ad-filter/releases/tag/v0.5.0 下载 `sm-ad-filter-0.5.0-store.zip`（不要解压）。
2. 开发者控制台打开 SM Clean View → 软件包 → 上传新软件包。
3. 商品详情：英文和中文的说明分别换成 `listing-en.md`、`listing-zh_CN.md` 的新正文，截图换成 `assets/` 里的新图。这一步可以以后再做，不影响更新。
4. 隐私权规范不用改：权限和数据使用与 0.4.9 相同。
5. 提交审核。通过后，已安装的用户会自动更新（需要 Chrome 128 或更新版本）。

### 每个版本的步骤

1. 改 `sm/release.json` 的版本号，把提交推到 `release/<版本号>` 分支。`sm-package.yml` 会在 Windows 上完成下面 2 到 4 步，并生成 GitHub 发布草稿。
2. 干净 LF 克隆中运行 `node sm/build.mjs --store`，生成 `build/sm-ad-filter-store`（不含内部测试与发布笔记，只带隐私政策）。
3. 对商店包跑同样的门禁：浏览器测试（Chromium、Edge）、原生弹窗、英文界面检查、`verify`。
4. 把 `build/sm-ad-filter-store` 的内容打成 zip（`manifest.json` 在 zip 根目录）。
5. 用 `node sm/store-assets.mjs` 按最终版本重新生成截图。

## 三、Chrome Web Store 提交

1. 开发者控制台 → 新增项目 → 上传 zip。
2. **商品详情**：名称、简短说明、详细说明用 `listing-en.md`；再添加"中文（中国）"语言，填 `listing-zh_CN.md`。
3. **图片**：
   - 商店图标：`assets/icon-128.png`
   - 截图（1280×800，最多 5 张）：英文用 `screenshot-1-en.png` … `screenshot-5-en.png`；中文语言下用 `-zh` 版本
   - 小宣传图（440×280）：`promo-small-440x280-en.png` / `-zh.png`
   - 横幅宣传图（1400×560，可选）：`promo-marquee-1400x560-en.png` / `-zh.png`
4. **类别**：隐私和安全（没有就选"工具"）；语言：英语，另加中文。
5. **隐私权规范**：逐项照抄 `privacy-practices.md`（单一用途、每个权限的理由、远程代码选"否"、数据使用全部不勾、三项声明全部勾选、隐私政策网址）。
6. **分发**：公开；地区按需要。提交审核。

说明：申请了 `<all_urls>`、`userScripts` 这类广泛权限的扩展通常要人工审核，时间可能从几天到几周。

## 四、Microsoft Edge 加载项提交

1. Partner Center → Edge → 新建扩展 → 上传同一个 zip。
2. **属性**：类别"效率"；隐私政策网址；网站；支持联系方式。
3. **商店列表**：英语和中文（简体）各一份；徽标用 `assets/logo-300.png`；截图同上（1280×800）；小宣传图 440×280、大宣传图 1400×560 可选。
4. **提交说明（给审核员）**：可写"Based on uBlock Origin Lite (GPL-3.0); no remote code; permissions as described in the listing; source: https://github.com/SamSeekmall/sm-ad-filter"。

## 五、Firefox 附加组件（以后再做）

Firefox 构建（`--firefox`）还没有在任何 Firefox 里加载过。AMO 要求对打包过的代码提交源码和构建说明（我们的后台脚本经 esbuild 打包）。等真机验证后再准备。

## 六、上架后

- 商店版的扩展 ID 会和你现在本地加载的不同；设置可以在控制中心导出、再在商店版导入。
- 以后每次发布：升版本号 → 推 `release/<版本号>` 分支跑门禁和构建 → 上传新 zip。商店会自动更新已安装的用户。
