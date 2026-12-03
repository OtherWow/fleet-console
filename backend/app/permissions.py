"""权限模型：页面(page) → 动作(action) → 接口(endpoint) 三层。

- 页面：对应前端菜单页，拥有页面权限才能看到菜单/进入页面
- 动作：挂在页面下，控制页面内按钮/操作
- 接口：挂在页面或动作下；请求到达时按 (method, 路由模板) 查找归属节点，
  用户拥有任一归属节点的权限码即放行。
- 未挂载任何节点的接口：默认拒绝（仅内置"管理员"角色可访问）。

以下为首次启动的种子数据；之后节点与接口挂载均可在"权限管理"页动态调整。
"""

# (page_code, name, 前端路由, 排序, page级endpoints, actions)
# action: (action_code, name, endpoints)
SEED_PAGES = [
    (
        "page:servers", "服务器", "/", 1,
        [
            ("GET", "/api/servers"),
            ("GET", "/api/servers/{server_id}"),
            ("GET", "/api/servers/{server_id}/snapshots"),
            ("GET", "/api/servers/{server_id}/snapshots/{snap_id}"),
            ("GET", "/api/servers/{server_id}/metrics"),  # 性能趋势，查看权限即可
            ("GET", "/api/servers/{server_id}/services/ops"),  # 服务操作记录，查看权限即可
        ],
        [
            ("act:servers.collect", "采集", [
                ("POST", "/api/servers/{server_id}/collect"),
                ("POST", "/api/servers/collect-all"),
            ]),
            ("act:servers.note", "修改备注/标签", [
                ("PUT", "/api/servers/{server_id}/note"),
            ]),
            ("act:servers.create", "添加服务器", [
                ("POST", "/api/servers"),
            ]),
            ("act:servers.update", "编辑服务器", [
                ("PUT", "/api/servers/{server_id}"),
            ]),
            ("act:servers.delete", "删除服务器", [
                ("DELETE", "/api/servers/{server_id}"),
            ]),
            # 服务运维：看日志（日志里可能有业务数据）与启停（会改动服务器）分开授权；
            # 两个都不默认下放给内置"操作员"，需要的话在角色管理里勾上
            ("act:servers.svc_logs", "查看服务日志", [
                ("POST", "/api/servers/{server_id}/services/logs"),
            ]),
            ("act:servers.svc_op", "重启/停止/启动服务", [
                ("POST", "/api/servers/{server_id}/services/action"),
            ]),
            # 网页终端为 WebSocket，鉴权在连接内单独完成，不经 enforce_endpoint，故无需挂载 endpoint
            # 常用命令的列表挂在这里：能开终端的人就能看到并使用
            ("act:servers.ssh", "网页终端(SSH)", [
                ("GET", "/api/quick-commands"),
            ]),
            # 增删改单独授权：全局命令所有人共用，不该谁都能改
            ("act:servers.quick_cmd", "管理终端常用命令", [
                ("POST", "/api/quick-commands"),
                ("PUT", "/api/quick-commands/{cmd_id}"),
                ("DELETE", "/api/quick-commands/{cmd_id}"),
            ]),
        ],
    ),
    (
        "page:users", "用户管理", "/users", 2,
        [
            ("GET", "/api/users"),
            ("GET", "/api/perms/tree"),  # 个人权限配置弹窗需要
            ("GET", "/api/roles"),  # 角色下拉需要
        ],
        [
            ("act:users.create", "新建用户", [("POST", "/api/users")]),
            ("act:users.update", "编辑用户(角色/状态/密码/个人权限)", [("PUT", "/api/users/{user_id}")]),
            ("act:users.delete", "删除用户", [("DELETE", "/api/users/{user_id}")]),
        ],
    ),
    (
        "page:roles", "角色管理", "/roles", 3,
        [
            ("GET", "/api/roles"),
            ("GET", "/api/perms/tree"),
        ],
        [
            ("act:roles.create", "新建角色", [("POST", "/api/roles")]),
            ("act:roles.update", "编辑角色", [("PUT", "/api/roles/{role_id}")]),
            ("act:roles.delete", "删除角色", [("DELETE", "/api/roles/{role_id}")]),
        ],
    ),
    (
        "page:perms", "权限管理", "/perms", 4,
        [
            ("GET", "/api/perms/tree"),
        ],
        [
            ("act:perms.manage", "节点与接口管理", [
                ("POST", "/api/perms/pages"),
                ("PUT", "/api/perms/pages/{page_id}"),
                ("DELETE", "/api/perms/pages/{page_id}"),
                ("POST", "/api/perms/actions"),
                ("PUT", "/api/perms/actions/{action_id}"),
                ("DELETE", "/api/perms/actions/{action_id}"),
                ("POST", "/api/perms/endpoints"),
                ("DELETE", "/api/perms/endpoints/{endpoint_id}"),
            ]),
        ],
    ),
]

# 旧平铺权限码 → 新节点码 的迁移映射
LEGACY_MAP = {
    "server:view": ["page:servers"],
    "server:collect": ["act:servers.collect"],
    "server:note": ["act:servers.note"],
    "server:manage": ["act:servers.create", "act:servers.update", "act:servers.delete"],
    "user:manage": ["page:users", "act:users.create", "act:users.update", "act:users.delete"],
    "role:manage": [
        "page:roles", "act:roles.create", "act:roles.update", "act:roles.delete",
        "page:perms", "act:perms.manage",
    ],
}
