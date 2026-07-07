import { useEffect } from "react";

export default function useDropZone(onFile: (file: File) => void) {
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();

    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) onFile(file);
    };

    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", onDrop);
    };
  }, [onFile]);
}
