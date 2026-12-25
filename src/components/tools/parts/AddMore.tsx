"use client";

import React, { useState } from "react";
import { Plus } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { QuietButton } from ".";

interface AddMoreProps {
  label: string;
  accept?: string;
  picker?: string;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}

/** The drop area again, folded into one button. */
export function AddMore({ label, accept = "application/pdf,.pdf", picker, disabled, onFiles }: AddMoreProps) {
  const [open, setOpen] = useState(false);
  if (!open) return <QuietButton icon={Plus} label={label} disabled={disabled} onClick={() => setOpen(true)} />;
  return (
    <FileDropzone
      accept={accept}
      picker={picker}
      multiple
      onFilesSelected={(files) => {
        setOpen(false);
        onFiles(files);
      }}
    />
  );
}
