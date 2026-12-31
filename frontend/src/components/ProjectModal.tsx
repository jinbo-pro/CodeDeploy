import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { toast } from "sonner";
import { newId } from "../db";
import * as bridge from "../services/bridge";
import { useDataStore } from "../stores/dataStore";
import type { Project } from "../types";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Field } from "./ui/field";
import { Input, InputGroup, Textarea } from "./ui/input";
import { InputNumber } from "./ui/input-number";

interface ProjectModalProps {
  open: boolean;
  project: Project | null;
  onCancel: () => void;
  onSaved?: (project: Project, isNew: boolean) => void;
}

export default function ProjectModal({ open, project, onCancel, onSaved }: ProjectModalProps) {
  const saveProject = useDataStore((s) => s.saveProject);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [description, setDescription] = useState("");
  const [sort, setSort] = useState<number | undefined>(undefined);
  const [errors, setErrors] = useState<{ name?: string; path?: string }>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(project?.name || "");
    setPath(project?.path || "");
    setDescription(project?.description || "");
    setSort(project?.sort);
    setErrors({});
  }, [open, project]);

  const pickDirectory = async () => {
    try {
      const dir = await bridge.selectDirectory("选择项目根目录");
      if (!dir) return;
      setPath(dir);
      if (!name.trim()) {
        const parts = dir.split(/[\\/]/).filter(Boolean);
        setName(parts[parts.length - 1] || dir);
      }
    } catch (error) {
      toast.error(`选择目录失败：${bridge.errorMessage(error)}`);
    }
  };

  const handleSave = async () => {
    const nextErrors: { name?: string; path?: string } = {};
    if (!name.trim()) nextErrors.name = "请输入项目名称";
    if (!path.trim()) nextErrors.path = "请选择或填写项目根目录";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    try {
      const now = Date.now();
      const record: Project = {
        id: project?.id || newId(),
        name: name.trim(),
        path: path.trim(),
        description: description.trim() || undefined,
        sort: sort === undefined || Number.isNaN(sort) ? undefined : Number(sort),
        createdAt: project?.createdAt || now,
        updatedAt: now,
      };
      await saveProject(record);
      toast.success(project ? "项目已更新" : "项目已添加");
      onSaved?.(record, !project);
      onCancel();
    } catch (error) {
      toast.error(`保存失败：${bridge.errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-[540px]">
        <DialogHeader>
          <DialogTitle>{project ? "编辑项目" : "新增项目"}</DialogTitle>
          <DialogDescription className="sr-only">项目信息</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 pt-1">
          <Field label="项目名称" required error={errors.name}>
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
              }}
              placeholder="例如：els-game"
              maxLength={80}
            />
          </Field>
          <Field label="项目根目录" required error={errors.path}>
            <InputGroup>
              <Input
                value={path}
                onChange={(e) => {
                  setPath(e.target.value);
                  if (errors.path) setErrors((prev) => ({ ...prev, path: undefined }));
                }}
                placeholder="本地项目根目录绝对路径，例如 /Users/name/my-project 或 E:\work\my-project"
              />
              <Button variant="ghost" size="sm" className="rounded-none border-l border-border" onClick={pickDirectory}>
                <FolderOpen className="size-3.5" />
                浏览
              </Button>
            </InputGroup>
          </Field>
          <Field label="排序值（可选）">
            <InputNumber value={sort} onChange={setSort} placeholder="数值越小越靠前，未填按名称排序" />
          </Field>
          <Field label="描述（可选）">
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="项目说明"
              maxLength={200}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={handleSave} loading={saving}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
