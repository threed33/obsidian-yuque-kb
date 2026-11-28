import { Menu, Notice } from "obsidian";
import { getValidMoveDestinations } from "../core/move-planner";
import type { KBSnapshot, KBTreeNode } from "../types";
import type YuqueKBPlugin from "../main";
import {
  ConfirmModal,
  InputNameModal,
  MoveNodeParentModal,
  NodeAppearanceModal,
  TargetKBSuggestModal
} from "../modals/kb-modals";

function getSiblingIndexAndCount(snapshot: KBSnapshot, node: KBTreeNode): { index: number; total: number } {
  const siblings = node.parentKey
    ? snapshot.nodeByKey.get(node.parentKey)?.children ?? []
    : snapshot.roots;
  return {
    index: siblings.findIndex((s) => s.key === node.key),
    total: siblings.length
  };
}

export function promptMoveNodeToParent(
  plugin: YuqueKBPlugin,
  snapshot: KBSnapshot,
  node: KBTreeNode
): void {
  const destinations = getValidMoveDestinations(snapshot, node.key);
  if (destinations.length === 0) {
    new Notice("当前没有其他可移动到的目标节点");
    return;
  }

  new MoveNodeParentModal(plugin.app, node.name, destinations, async (destKey) => {
    const kbId = snapshot.manifest.id;
    if (destKey === null) {
      await plugin.operations.moveNodeToRoot(kbId, node.key);
    } else {
      await plugin.operations.moveNode(kbId, node.key, destKey, "inside");
    }
  }).open();
}

export function openKBNodeContextMenu(
  plugin: YuqueKBPlugin,
  e: MouseEvent,
  snapshot: KBSnapshot,
  node: KBTreeNode
): void {
  const kbId = snapshot.manifest.id;
  const menu = new Menu();

  const promptDoc = (parentKey: string | null) => {
    new InputNameModal(plugin.app, {
      title: parentKey ? "新建子文档" : "新建文档",
      placeholder: "输入文档标题...",
      confirmText: "创建",
      onSubmit: async (title) => {
        await plugin.operations.createDocument(kbId, parentKey, title, true);
      }
    }).open();
  };

  const promptGroup = (parentKey: string | null) => {
    new InputNameModal(plugin.app, {
      title: parentKey ? "新建子分组" : "新建分组",
      placeholder: "输入分组名称...",
      confirmText: "创建",
      onSubmit: async (name) => {
        await plugin.operations.createGroup(kbId, parentKey, name);
      }
    }).open();
  };

  menu.addItem((item) =>
    item
      .setTitle("新建子文档（子文件）")
      .setIcon("file-plus")
      .onClick(() => promptDoc(node.key))
  );

  menu.addItem((item) =>
    item
      .setTitle("新建同级文档（文件）")
      .setIcon("file-plus-2")
      .onClick(() => promptDoc(node.parentKey))
  );

  menu.addItem((item) =>
    item
      .setTitle("新建子分组（子文件夹）")
      .setIcon("folder-plus")
      .onClick(() => promptGroup(node.key))
  );

  menu.addItem((item) =>
    item
      .setTitle("新建同级分组（文件夹）")
      .setIcon("folder-plus")
      .onClick(() => promptGroup(node.parentKey))
  );

  menu.addSeparator();

  const { index, total } = getSiblingIndexAndCount(snapshot, node);
  if (index > 0) {
    menu.addItem((item) =>
      item
        .setTitle("上移一位")
        .setIcon("arrow-up")
        .onClick(() => void plugin.operations.shiftNodeOrder(kbId, node.key, "up"))
    );
  }
  if (index >= 0 && index < total - 1) {
    menu.addItem((item) =>
      item
        .setTitle("下移一位")
        .setIcon("arrow-down")
        .onClick(() => void plugin.operations.shiftNodeOrder(kbId, node.key, "down"))
    );
  }

  menu.addItem((item) =>
    item
      .setTitle("移动到指定父节点...")
      .setIcon("folder-symlink")
      .onClick(() => promptMoveNodeToParent(plugin, snapshot, node))
  );

  if (node.parentKey !== null) {
    menu.addItem((item) =>
      item
        .setTitle("移至知识库根目录")
        .setIcon("corner-left-up")
        .onClick(() => void plugin.operations.moveNodeToRoot(kbId, node.key))
    );
  }

  const otherKBs = plugin.store.getAllSnapshots().filter((s) => s.manifest.id !== kbId);
  if (otherKBs.length > 0) {
    menu.addItem((item) =>
      item
        .setTitle("移动到其他知识库...")
        .setIcon("arrow-right-left")
        .onClick(() => {
          new TargetKBSuggestModal(plugin.app, otherKBs, async (targetKbId) => {
            await plugin.operations.moveNodeToAnotherKB(kbId, node.key, targetKbId);
          }).open();
        })
    );
  }

  menu.addSeparator();

  if (node.kind === "document" && node.filePath) {
    menu.addItem((item) =>
      item
        .setTitle("在新标签页中打开")
        .setIcon("arrow-up-right")
        .onClick(() => {
          if (node.filePath) {
            void plugin.operations.openDocument(node.filePath, true);
          }
        })
    );
    menu.addItem((item) =>
      item
        .setTitle("复制双链 [[...]]")
        .setIcon("link")
        .onClick(async () => {
          const link = `[[${node.name}]]`;
          try {
            await navigator.clipboard.writeText(link);
            new Notice(`已复制 ${link}`);
          } catch {
            new Notice(`双链：${link}`);
          }
        })
    );
  }

  if (node.kind === "group") {
    menu.addItem((item) =>
      item
        .setTitle("转为文档节点（创建正文）")
        .setIcon("file-text")
        .onClick(() => void plugin.operations.convertGroupToDocument(kbId, node.key))
    );
  } else if (node.folderPath && node.children.length > 0) {
    menu.addItem((item) =>
      item
        .setTitle("转为纯分组（移出自身正文）")
        .setIcon("folder")
        .onClick(() => {
          new ConfirmModal(
            plugin.app,
            "转为纯分组",
            `将把「${node.name}」自身正文移入回收站，其子文档保持不变。确定继续吗？`,
            "转为分组",
            async () => {
              await plugin.operations.convertDocumentToGroup(kbId, node.key);
            }
          ).open();
        })
    );
  }

  menu.addItem((item) =>
    item
      .setTitle("设置图标与颜色...")
      .setIcon("palette")
      .onClick(() => {
        new NodeAppearanceModal(
          plugin.app,
          node.name,
          node.icon,
          node.color,
          async (appearance) => {
            await plugin.operations.updateNodeAppearance(kbId, node.key, appearance);
          }
        ).open();
      })
  );

  menu.addItem((item) =>
    item
      .setTitle("重命名")
      .setIcon("pencil")
      .onClick(() => {
        new InputNameModal(plugin.app, {
          title: "重命名节点",
          initialValue: node.name,
          confirmText: "保存",
          onSubmit: async (newName) => {
            await plugin.operations.renameNode(kbId, node.key, newName);
          }
        }).open();
      })
  );

  const revealTarget = node.filePath ?? node.folderPath;
  if (revealTarget) {
    const appWithShow = plugin.app as unknown as { showInFolder?: (path: string) => void };
    if (typeof appWithShow.showInFolder === "function") {
      menu.addItem((item) =>
        item
          .setTitle("在系统文件管理器中显示")
          .setIcon("external-link")
          .onClick(() => {
            appWithShow.showInFolder?.(revealTarget);
          })
      );
    }
  }

  menu.addSeparator();

  menu.addItem((item) =>
    item
      .setTitle("删除（移至回收站）")
      .setIcon("trash-2")
      .onClick(() => {
        const extra =
          node.children.length > 0 ? `及其包含的 ${node.children.length} 个直接子节点` : "";
        new ConfirmModal(
          plugin.app,
          "删除确认",
          `确定将「${node.name}」${extra}移至回收站吗？`,
          "移至回收站",
          async () => {
            await plugin.operations.deleteNode(kbId, node.key);
          }
        ).open();
      })
  );

  menu.showAtMouseEvent(e);
}
