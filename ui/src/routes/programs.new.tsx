import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactElement, useEffect } from "react";
import { SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { ProgramBuilder } from "@/components/programs/ProgramBuilder";
import { setJustSavedProgram } from "@/components/programs/savedProgram";
import { useCatalogSelector } from "@/components/registry/formatters";
import { PageHeader } from "@/components/ui/PageHeader";
import { programLink } from "@/routes/programs";

export function CreateProgramRouteView(): ReactElement {
  const navigate = useNavigate();
  const catalogStatus = useCatalogSelector((state) => state.catalogStatus);
  const loadCatalog = useCatalogSelector((state) => state.loadCatalog);

  useEffect(() => {
    if (catalogStatus === "idle") {
      void loadCatalog({ includeArchived: true });
    }
  }, [catalogStatus, loadCatalog]);

  return (
    <div className="flex flex-col gap-5" data-testid="create-program-view">
      <PageHeader
        title="Create Program"
        subtitle="Training cycle, split days and exercises."
        actions={
          <Link
            to="/programs"
            data-testid="back-to-programs-link"
            className={SECONDARY_BUTTON_CLASS}
          >
            ← Programs
          </Link>
        }
      />
      <ProgramBuilder
        mode="create"
        onSaved={(saved) => {
          setJustSavedProgram(saved.program);
          void navigate({ to: "/programs" });
        }}
        onCancel={() => {
          void navigate({ to: "/programs" });
        }}
        renderProgramLink={programLink}
      />
    </div>
  );
}
