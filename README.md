# dsh-linux-hud · 侧边栏 Linux 主机状态卡片

DeepSeek Harness 的纯本地客户端插件：在**侧边栏底部**（`sidebar.footer.action` 槽位）放一张小卡片，实时显示这台 Linux 主机的状态，每 3 秒轮询一次。点右上角 `▾` / `▸` 可折叠；侧栏收成窄条时自动隐藏。

显示内容：

- CPU 使用率 / 核心数 / 每核柱状条 / 1·5·15 分钟负载
- 内存、工作目录所在分区的磁盘占用（带进度条）
- 备份盘、移动盘：已挂载 / 未挂载 / 未接
- 温度：SoC（`thermal_zone0`）与 `coretemp`，风扇转速（有的话）
- 网络收发速率、开机时长
- CPU 占用 Top 3 进程
- `web` 端口（默认 3080）与 `phone` 端口（默认 8788）是否在监听

## 数据来源

Host 半边注册一条 `GET /plugins/linux-hud/stats` 路由（`webServer.register` + `connection.requestRejection` 鉴权，与 DSH 自己的接口同一道身份边界），读 `/proc`、`/sys` 和 `statfs` 收集数据，不起子进程。浏览器半边只通过同源请求读这条路由。折叠状态存在 localStorage 的 `dsh.linux-hud.dock.open.v1`。

## 可配置项（环境变量）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DSH_LINUX_HUD_WORKSPACE` | `~/workspace` | 显示占用率的分区（该目录所在的挂载点） |
| `DSH_LINUX_HUD_BACKUP_DISK` | `/mnt/backup` | 备份盘挂载点 |
| `DSH_LINUX_HUD_MEDIA_DISK` | `/mnt/usb1_3-1` | 移动盘挂载点 |
| `DSH_LINUX_HUD_WEB_PORT` | `3080` | 要检测监听的 web 端口 |
| `DSH_LINUX_HUD_PHONE_PORT` | `8788` | 要检测监听的手机通道端口 |

## 安装

```bash
PROFILE=~/.dsh/profiles/web          # ← 换成你自己的 profile 目录
git clone https://github.com/lczgls/dsh-linux-hud.git "$PROFILE/plugins/dsh-linux-hud"
```

在 profile 的 `package.json` 里登记：

```jsonc
{
  "dependencies": {
    "dsh-linux-hud": "link:./plugins/dsh-linux-hud"
  },
  "dsh": {
    "profile": {
      "bundles": ["...", "dsh-linux-hud"]
    }
  }
}
```

或者用 CLI：`dsh plugin --profile web add link:./plugins/dsh-linux-hud`。装完刷新页面（`Ctrl+R`）即可看到卡片。

## 改代码之后怎么生效

| 改了 | 生效方式 |
|---|---|
| `client.js`（界面） | 刷新页面 |
| `index.js` / `stats.js`（宿主路由与采集） | 重启 `dsh-web`（或 `kill` 主进程让 systemd 拉起） |

## 兼容性

- 适配 DSH 0.3.0（在 0.3.0-rc.4 上验证）。0.3.0 的 `sidebar.footer.action` 槽位多了一层 `div[data-plugin][data-slot-item]` 包装，原来的 `div:has(> div > [data-dsh-linux-hud])` 选择器不再命中，因此在 `client.js` 里补了 `div:has(> [data-slot="sidebar.footer.action"]){flex-direction:column}`，让 footer 槽位保持纵向布局、和 token 读数组件不挤在一行。
- peer 依赖 `@deepseek-ai/cordis` `~4.0.5`。

## 文件

- `index.js` — Host 半边：注册 `/plugins/linux-hud/stats` 路由
- `stats.js` — 采集逻辑（`/proc`、`/sys`、`statfs`）
- `client.js` — 浏览器半边：卡片组件与样式注入
- `package.json` — 插件清单（`dsh.client` 指定 web 端入口）
