import { ChevronDown, ChevronUp, Contrast, Plug, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEMOS } from './demos';
import type { LiveSession } from './cad/classcadBridge';
import { isLaserCut, isPrinted, jointTarget, printedParts, type ActorClip, type PrinterId, type TryAction, type TryScenario } from './model/assemblySchema';
import { isWallStage, resolveTimeline, scheduleStage } from './model/buildTimeline';
import { DEFAULT_TIER, hasJoineryTiers, joineryFacts, withJoinery, type JoineryTierId } from './model/joineryTiers';
import { loadAssembly, type Assembly } from './model/loadAssembly';
import { handEndS } from './model/handScript';
import { handFor, placeFor } from './model/loadPlace';
import { warmHand } from './physics/box3dWorld';
import type { LoadedScene } from './model/loadScene';
import { findSavings } from './model/costOptimizer';
import { boardOf, planCuts, sidesMm } from './model/cutPlan';
import { clockOfLayer, PRINTERS, printReadout } from './model/printing';
import { planPlates } from './model/printPlates';
import { LASER_S, laserReadout, MACHINES } from './model/laserCutting';
import { downloadLaserSvg } from './model/laserSvg';
import { AUTOPLAY_INTERVAL_MS } from './model/stepAnimation';
import { downloadStl } from './model/stlExport';
import { formatLength, formatSize, STORES, type Store } from './model/storeCatalog';
import { openInRoom } from './model/usdzExport';
import { WALL_S, withWall, type AnchorPick } from './model/wallMount';
import { runCrowdTest, whatVaries } from './physics/crowdTest';
import { movingPartsAbove, pushShareOf, TEST_LOAD_KG, type PushDirection } from './physics/physicsSetup';
import { runDesignChecks } from './physics/scenarioRunner';
import { checkWall } from './physics/wallAnchorPhysics';
import type { Highlight } from './scene/BuildScene';
import type { SectionAxis } from './scene/section';
import type { Push } from './scene/TryScene';
import type { StageView } from './scene/TimelineBuildScene';
import { Workbench, type SceneView } from './scene/Workbench';
import { BuildPanel, type BuildView } from './ui/BuildPanel';
import { BuildTimelineBar } from './ui/BuildTimelineBar';
import { ConnectDialog } from './ui/ConnectDialog';
import { twoDigits } from './ui/controls';
import { CrowdTest, type Crowd } from './ui/CrowdTest';
import { DesignChecks, type Checks } from './ui/DesignChecks';
import { createFoley, type Foley } from './ui/foley';
import { InspectPanel } from './ui/InspectPanel';
import type { LaserControls } from './ui/LaserPanel';
import { Logo } from './ui/Logo';
import { PrepCutsPanel } from './ui/PrepCutsPanel';
import type { PrintControls } from './ui/PrintPanel';
import { usePrintChecks } from './ui/usePrintChecks';
import { PlaceCard } from './ui/PlaceCard';
import { ProjectPicker } from './ui/ProjectPicker';
import { SceneWorkspace } from './ui/SceneWorkspace';
import { useTheme } from './ui/theme';
import { TryDock } from './ui/TryDock';
import type { WallBuild } from './ui/WallControls';
import { LoadHud, TryPanel } from './ui/TryPanel';
import { useLighting } from './ui/useLighting';
import { followBuild, isGone, openScene, revisionOf } from './ui/sceneOfBuild';

const TABS = [
  { id: 'build', label: 'Build it' },
  { id: 'try', label: 'Try it' },
  { id: 'inspect', label: 'Inspect' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const SOURCE_LABEL: Record<Assembly['source'], string> = {
  bundle: 'CAD bundle',
  'built-in': 'Built-in model',
  local: 'Local bundle',
  classcad: 'From ClassCAD',
};

/** What Use it does, in seconds from the click. Each move has the time to settle before the next. */
const DEMO = { loadS: 1.1, closeS: 2.4, endS: 3.5 };
/** After the last action of a scenario. */
const AFTER_S = 1.2;
/** Time a weight takes to fall on the panel. */
const FALL_S = 0.08;

/** A page opened with `?invite=…` offers to join that session, through the ClassCAD of this machine. */
function inviteOfPage(): string {
  const invite = new URLSearchParams(window.location.search).get('invite');
  return invite ? `ws://127.0.0.1:9098/session?invite=${encodeURIComponent(invite)}` : '';
}

/** A page opened with `?build=…` shows what `workshop_publish` put on this server under that name. */
const BUILD_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

type Build = { model: Assembly | null; scene: LoadedScene | null; notice?: string; /** It has no model any more, only a scene. */ alone?: boolean };

/** A build is a model, a scene, or both. */
async function openBuild(name: string): Promise<Build> {
  if (!BUILD_NAME.test(name)) return { model: { ...(await DEMOS[0]!.load()), notice: 'The address asks for a build with a name that is not valid.' }, scene: null };
  const folder = `/builds/${name}/`;
  const found = await openScene(folder);
  if (!found) return { model: await openModel(name), scene: null };
  const model = await loadAssembly(`${folder}assembly.json`);
  if (model.source === 'bundle') return { model, scene: found.scene, notice: found.notice };
  return { model: null, scene: found.scene, notice: found.notice, alone: await isGone(folder, 'assembly.json') };
}

async function openModel(name: string): Promise<Assembly> {
  const loaded = await loadAssembly(`/builds/${name}/assembly.json`);
  return loaded.source === 'bundle' ? loaded : { ...loaded, notice: `The build “${name}” could not be opened. ${loaded.notice ?? ''}`.trim() };
}

export function App() {
  const [assembly, setAssembly] = useState<Assembly | null>(null);
  const [pageInvite] = useState(inviteOfPage);
  const [connectOpen, setConnectOpen] = useState(pageInvite !== '');
  const [session, setSession] = useState<LiveSession | null>(null);

  /** The project of the header; null once the user has opened a model of their own. */
  const [demoId, setDemoId] = useState<string | null>(DEMOS[0]!.id);
  const [loadSeq, setLoadSeq] = useState(0);
  const [showLive, setShowLive] = useState(false);
  /** Counts what was asked for: only the last one is shown, whichever arrives first. */
  const asked = useRef(0);
  /** The scene of the build, and what is wrong with a newer one. It may have a model next to it, or none. */
  const [scene, setScene] = useState<LoadedScene | null>(null);
  const [sceneNotice, setSceneNotice] = useState<string>();
  /** Of the build on screen. It is asked for first: what is published while the build is read is then seen as newer. */
  const revision = useRef<string | null>(null);
  const [mode, setMode] = useState<'scene' | Tab>('build');
  const open = useCallback((opened: Assembly, id: string | null) => {
    asked.current++;
    setScene(null);
    setMode('build');
    setAssembly(opened);
    setDemoId(id);
    setLoadSeq((n) => n + 1);
    setShowLive(false);
  }, []);
  const openDemo = useCallback(
    async (id: string) => {
      const mine = ++asked.current;
      const loaded = await DEMOS.find((demo) => demo.id === id)!.load();
      if (mine === asked.current) open(loaded, id);
    },
    [open],
  );
  useEffect(() => {
    const build = new URLSearchParams(window.location.search).get('build');
    if (build === null) void openDemo(DEMOS[0]!.id);
    else {
      const mine = ++asked.current;
      const first = BUILD_NAME.test(build) ? revisionOf(`/builds/${build}/`).then((found) => void (revision.current = found)) : Promise.resolve();
      void first.then(() => openBuild(build)).then(({ model, scene: made, notice }) => {
        if (mine !== asked.current) return;
        if (model) open(model, null);
        if (!made && !notice) return;
        setScene(made);
        setSceneNotice(notice);
        setMode('scene');
      });
    }
    return () => void asked.current++;
  }, [openDemo, open]);

  // What is published again is shown at once, whichever of its files has changed. The tab stays.
  const buildName = new URLSearchParams(window.location.search).get('build');
  const followed = buildName !== null && BUILD_NAME.test(buildName) && (mode === 'scene' ? scene !== null : demoId === null && assembly?.source === 'bundle');
  useEffect(() => {
    if (!followed) return;
    return followBuild(`/builds/${buildName}/`, revision, () => {
      const mine = ++asked.current;
      void openBuild(buildName!).then(({ model, scene: made, notice, alone }) => {
        if (mine !== asked.current) return;
        // One that is broken does not take the place of one that works.
        if (made) setScene(made);
        setSceneNotice(notice);
        if (!made && !notice) {
          setScene(null);
          setMode((now) => (now === 'scene' ? 'build' : now));
        }
        if (alone) {
          setAssembly(null);
          setMode('scene');
        }
        if (!model) return;
        setAssembly((now) => (model.source === 'bundle' || !now ? model : { ...now, notice: model.notice }));
        if (model.source === 'bundle') setLoadSeq((n) => n + 1);
      });
    });
  }, [followed, buildName]);

  // A session that is replaced, or left behind when the app goes away, is closed.
  useEffect(() => () => void session?.disconnect(), [session]);

  const live = showLive ? session : null;

  return (
    <>
      {mode === 'scene' && scene ? (
        <SceneWorkspace scene={scene} notice={sceneNotice} onDemo={(id) => void openDemo(id)} tabs={assembly && <Tabs current="scene" withScene onTab={setMode} />} />
      ) : mode === 'scene' ? (
        <p className="loading scene-problem" role="alert">{sceneNotice}</p>
      ) : assembly ? (
        // A new model starts from a clean state, even when its manifest shares an id with the previous one.
        <Workspace
          key={`${assembly.manifest.id}:${assembly.source}:${loadSeq}`}
          assembly={assembly}
          demoId={demoId}
          firstTab={mode}
          onTab={setMode}
          onScene={scene ? () => setMode('scene') : undefined}
          onDemo={(id) => void openDemo(id)}
          live={live}
          onLeaveLive={() => setShowLive(false)}
          connected={session !== null}
          onConnect={() => setConnectOpen(true)}
        />
      ) : (
        <p className="loading" role="status">
          Loading model…
        </p>
      )}
      {connectOpen && (
        <ConnectDialog
          initialLink={pageInvite}
          session={session}
          onSession={setSession}
          onShowLive={() => {
            setShowLive(true);
            setConnectOpen(false);
          }}
          onAssembly={(opened) => {
            open(opened, null);
            setConnectOpen(false);
          }}
          onClose={() => setConnectOpen(false)}
        />
      )}
    </>
  );
}

/** The modes. A scene next to a model comes first. */
function Tabs({ current, withScene, onTab }: { current: Tab | 'scene'; withScene: boolean; onTab: (tab: Tab | 'scene') => void }): ReactNode {
  return (
    <nav className="tabs" aria-label="Modes">
      {[...(withScene ? [{ id: 'scene', label: 'Scene' } as const] : []), ...TABS].map(({ id, label }) => (
        <button key={id} type="button" aria-current={current === id ? 'page' : undefined} onClick={() => onTab(id)}>
          {label}
        </button>
      ))}
    </nav>
  );
}

type WorkspaceProps = {
  assembly: Assembly;
  demoId: string | null;
  firstTab: Tab;
  onTab: (tab: Tab) => void;
  /** For a model with a scene next to it. */
  onScene?: () => void;
  onDemo: (id: string) => void;
  live: LiveSession | null;
  onLeaveLive: () => void;
  connected: boolean;
  onConnect: () => void;
};

function Workspace({ assembly: drawn, demoId, firstTab, onTab, onScene, onDemo, live, onLeaveLive, connected, onConnect }: WorkspaceProps) {
  /** How the boards are held together: the model as it was drawn, or with other hardware. */
  const [tier, setTier] = useState<JoineryTierId>(DEFAULT_TIER);
  /** For a piece that hangs on a wall: which one. It changes the anchors, the last step and what to buy. */
  const [wall, setWall] = useState(drawn.manifest.wallMount?.defaultWall);
  /** Its anchors: as many as in the file, until the user says how many. */
  const [anchorPick, setAnchorPick] = useState<AnchorPick>({});
  const joined = useMemo(() => ({ ...drawn, manifest: withJoinery(drawn.manifest, tier) }), [drawn, tier]);
  const assembly = useMemo(() => ({ ...joined, manifest: withWall(joined.manifest, wall, anchorPick) }), [joined, wall, anchorPick]);
  const { manifest } = assembly;
  const hasTiers = useMemo(() => hasJoineryTiers(drawn.manifest), [drawn]);
  const [theme, toggleTheme] = useTheme();
  const [tab, setTab] = useState<Tab>(firstTab);
  const [panelOpen, setPanelOpen] = useState(true);
  const [viewResetKey, setViewResetKey] = useState(0);
  const [cameraMoved, setCameraMoved] = useState(false);

  // Build it
  const [buildView, setBuildView] = useState<BuildView>('guide');
  const [storeId, setStoreId] = useState<Store['id']>('FR');
  const store = STORES.find(({ id }) => id === storeId)!;
  const wholePlan = useMemo(() => planCuts(manifest, store), [manifest, store]);
  const savings = useMemo(() => findSavings(manifest, store, wholePlan), [manifest, store, wholePlan]);
  /** One board less: some pieces are sawn from a thicker one. */
  const [saving, setSaving] = useState(false);
  const saved = saving ? savings : null;
  const plan = saved?.plan ?? wholePlan;
  const printed = isPrinted(manifest);
  const { printSpec } = manifest;
  const [printer, setPrinter] = useState(printSpec?.printer ?? 'bambu-a1');
  const prints = useMemo(() => (printed ? planPlates(drawn, printer) : undefined), [drawn, printed, printer]);
  const timeline = useMemo(() => resolveTimeline(manifest, plan, prints), [manifest, plan, prints]);
  const stageOfStep = (index: number) => timeline.findIndex(({ step }) => step !== undefined && step === manifest.steps[index]?.step);
  const lasered = isLaserCut(manifest);
  // It opens on the first step of the guide; the bar goes back to the boards. A print begins with its plate, a laser with its bed.
  const [stageId, setStageIndex] = useState(() => (printed || lasered ? 0 : Math.max(0, stageOfStep(0))));
  const stageIndex = Math.min(stageId, timeline.length - 1);
  const stage = timeline[stageIndex];
  const schedule = useMemo(() => (stage ? scheduleStage(stage, plan) : undefined), [stage, plan]);
  const [group, setGroup] = useState(0);
  const [seek, setSeek] = useState<StageView['seek']>(null);
  /** The clock of the 3D view, and where Stop left it. */
  const stageClock = useRef(0);
  const [heldS, setHeldS] = useState<number | null>(null);
  const stepIndex = Math.max(0, manifest.steps.findIndex(({ step }) => step === stage?.step));
  const setStage = (index: number, stages = timeline.length) => {
    setSeek(null);
    setHeldS(null);
    setGroup(0);
    setStageIndex(Math.min(stages - 1, Math.max(0, index)));
  };
  const setStepIndex = (index: number) => setStage(stageOfStep(index));
  /** The whole build, stage after stage. */
  const [filming, setFilming] = useState(false);
  const lastStage = timeline.length - 1;
  const [playing, setPlaying] = useState(false);
  const [explode, setExplode] = useState(0);
  const [showGhost, setShowGhost] = useState(false);
  const lastStep = manifest.steps.length - 1;

  useEffect(() => {
    if (!playing || tab !== 'build') return;
    if (stepIndex >= lastStep) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setStepIndex(stepIndex + 1), AUTOPLAY_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [playing, tab, stepIndex, lastStep]);

  const fromS = seek?.fromS ?? 0;
  useEffect(() => {
    if (!filming || tab !== 'build' || !schedule) return;
    const timer = setTimeout(() => {
      if (stageIndex >= lastStage) setFilming(false);
      else setStage(stageIndex + 1);
    }, (schedule.durationS - fromS) * 1000);
    return () => clearTimeout(timer);
    // `setStage` only depends on what is listed.
  }, [filming, tab, stageIndex, lastStage, schedule, fromS]);

  // 3D print
  const [layerTold, setLayer] = useState(0);
  const layers = stage?.plate?.layers ?? 0;
  /** The 3D view tells it a frame after the plate has changed. */
  const layer = Math.min(layerTold, layers);
  const changePrinter = (next: PrinterId) => {
    setPlaying(false);
    setFilming(false);
    setPrinter(next);
    // Another printer may take more plates, or fewer: the same one, or the last.
    const stages = resolveTimeline(manifest, plan, planPlates(drawn, next));
    setStage(stages.findLastIndex(({ phase, plate }) => phase === stage?.phase && (plate?.number ?? 0) <= (stage.plate?.number ?? 0)), stages.length);
  };
  const printChecks = usePrintChecks(drawn, prints, printer, tab === 'build', (number) => {
    goToStage(timeline.findIndex(({ phase, plate }) => phase === 'print-bed' && plate?.number === number));
    // Also when the user had moved the camera.
    setViewResetKey((key) => key + 1);
    setCameraMoved(false);
  });
  const print: PrintControls | undefined = prints && printChecks
    ? {
        spec: printSpec!,
        printer,
        onPrinter: changePrinter,
        plan: prints,
        checks: printChecks.panel,
        onPlate: (number) => goToStage(timeline.findIndex(({ phase, plate }) => phase === stage?.phase && plate?.number === number)),
        layer,
        total: layers,
        onLayer: (next) => {
          setPlaying(false);
          setFilming(false);
          setHeldS(clockOfLayer(next, layers));
          setLayer(next);
        },
        onDownload: (plate) => {
          const turns = new Map(prints.plates.flatMap(({ parts }) => parts.map(({ part, turn }) => [part.id, turn])));
          const parts = plate ? plate.parts.map(({ part }) => part) : printedParts(manifest);
          parts.forEach((part) => downloadStl(manifest.id, part, assembly.geometries.get(part.id)!, turns.get(part.id)));
        },
      }
    : undefined;
  const { label: printerLabel, widthMm, depthMm } = PRINTERS[printer];

  // Laser
  const { laserSpec } = manifest;
  const [machine, setMachine] = useState(laserSpec?.machine ?? 'xtool-s1');
  const [progress, setProgress] = useState(0);
  const laser: LaserControls | undefined = lasered
    ? {
        spec: laserSpec!,
        machine,
        onMachine: setMachine,
        percent: Math.round(progress * 100),
        onPercent: (percent) => {
          setPlaying(false);
          setFilming(false);
          setHeldS((percent / 100) * LASER_S);
          setProgress(percent / 100);
        },
        onDownload: () => downloadLaserSvg(manifest),
      }
    : undefined;

  // The last step of what hangs on a wall
  const [wallShare, setWallShare] = useState(0);
  const onWallStage = stage !== undefined && isWallStage(stage);
  const wallPlaying = heldS === null && wallShare < 1;
  const chooseInBuild =
    <T,>(choose: (value: T) => void) =>
    (value: T) => {
      setPlaying(false);
      setFilming(false);
      choose(value);
    };
  const wallBuild: WallBuild | undefined =
    onWallStage && wall
      ? {
          mount: manifest.wallMount!,
          onWall: chooseInBuild(setWall),
          onSize: chooseInBuild((size) => setAnchorPick((now) => ({ ...now, size }))),
          onCount: chooseInBuild((count) => setAnchorPick((now) => ({ ...now, count }))),
          percent: Math.round(wallShare * 100),
          onPercent: (percent) => {
            setPlaying(false);
            setFilming(false);
            setHeldS((percent / 100) * WALL_S);
            setWallShare(percent / 100);
          },
          playing: wallPlaying,
          onPlaying: (next) => {
            setPlaying(false);
            setFilming(false);
            if (!next) return setHeldS(stageClock.current);
            const from = heldS !== null && heldS < WALL_S ? heldS : 0;
            setHeldS(null);
            setWallShare(from / WALL_S);
            setSeek({ group: null, fromS: from });
          },
        }
      : undefined;

  const readout =
    stage?.phase === 'laser-cut' ? laserReadout(progress, laserSpec!) : stage?.phase === 'laser-bed' ? `${MACHINES[machine].label} · ${laserSpec!.bedMm.join(' × ')} mm` :
    stage?.phase === 'print-layers' ? printReadout(layer, layers, printSpec!, prints!.plates.length) : stage?.phase === 'print-bed' ? `${printerLabel} · ${widthMm} × ${depthMm} mm` : undefined;

  // Each stage of the guide is read from its title.
  const panelContent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (buildView === 'guide' && panelContent.current) panelContent.current.scrollTop = 0;
  }, [stageIndex, buildView]);

  const changeFilming = (next: boolean) => {
    setPlaying(false);
    setFilming(next);
    if (!next) {
      setHeldS(stageClock.current);
      return;
    }
    setExplode(0);
    if (buildView === 'bom') changeBuildView('guide');
    if (heldS !== null) {
      setHeldS(null);
      setSeek({ group: null, fromS: heldS });
      return;
    }
    // From the start, or again from the start of this stage.
    setStage(stageIndex >= lastStage ? 0 : stageIndex);
    setSeek({ group: null });
  };
  /** The same stage from its start, with the other hardware. */
  const changeTier = (next: JoineryTierId) => {
    setPlaying(false);
    setFilming(false);
    setStage(stageIndex);
    setTier(next);
  };
  /** A choice in the timeline ends what was playing, and shows the stage. */
  const goToStage = (index: number) => {
    setPlaying(false);
    setFilming(false);
    setStage(index);
    if (buildView === 'bom') changeBuildView('guide');
  };

  const changePlaying = (next: boolean) => {
    setFilming(false);
    setHeldS(null);
    if (next && stepIndex >= lastStep) setStepIndex(0);
    setPlaying(next);
  };

  // Prep & Cuts
  const [pickedId, setPickedId] = useState<string | null>(null);
  /** The piece under the mouse, shown for as long as it is there. */
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const showCuts = tab === 'build' && buildView === 'cuts' && !live;
  const highlight = useMemo((): Highlight | null => {
    const part = manifest.parts.find(({ id }) => id === (previewId ?? pickedId));
    if (!part) return null;
    const [length, width, thickness] = sidesMm(saved?.manifest.parts.find(({ id }) => id === part.id) ?? part);
    const { system } = store;
    const board = boardOf(plan, part.id);
    const inBar = plan.linear?.bars.some((bar) => bar.pieces.some(({ partId }) => partId === part.id));
    const size = inBar
      ? formatLength(length, system)
      : system === 'imperial' && board
        ? // The board of the store, which is not always as thick as the model.
          `${formatSize([length, width], system)} × ${board.short}`
        : formatSize([length, width, thickness], system);
    return { partId: part.id, label: part.name, size };
  }, [manifest, plan, saved, store, pickedId, previewId]);
  const changeBuildView = (next: BuildView) => {
    setBuildView(next);
    setPreviewId(null);
  };

  // Try it
  const { joints } = manifest;
  /** Where each joint is wanted: meters for a slider, radians for a revolute one. */
  const [openings, setOpenings] = useState<Record<string, number>>({});
  const [loadKg, setLoadKg] = useState(0);
  const [zoneId, setZoneId] = useState(manifest.loadZones[0]?.id);
  const [heatmap, setHeatmap] = useState(false);
  const [pushFrom, setPushFrom] = useState<PushDirection>('side');
  const [push, setPush] = useState<Push | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [tiltDeg, setTiltDeg] = useState(0);
  const [held, setHeld] = useState(false);
  const zone = manifest.loadZones.find((candidate) => candidate.id === zoneId);
  // The drawer is taken out as soon as the shelf below it is chosen, not when a weight falls on it.
  const removed = useMemo(() => (zone ? movingPartsAbove(manifest, zone) : new Set<string>()), [manifest, zone]);

  /** Whether it hangs on its wall, and whether it still does. */
  const [hung, setHung] = useState(wall !== undefined);
  const [fallen, setFallen] = useState(false);
  const mounted = hung ? wall : undefined;
  useEffect(() => setFallen(false), [resetKey, mounted, removed.size, manifest.wallMount]);
  const anchors = mounted ? checkWall(manifest, mounted, { openings, loadKg, zone, removed }) : null;
  /** What fell is hung again before it is used in another way. */
  const hangAgain = () => fallen && setResetKey((key) => key + 1);

  const setOpening = useCallback((jointId: string, value: number) => {
    setOpenings((current) => ({ ...current, [jointId]: value }));
  }, []);
  const toggleJoint = useCallback(
    (jointId: string) => {
      const joint = manifest.joints.find((candidate) => candidate.id === jointId);
      if (!joint) return;
      setOpenings((current) => {
        const isOpen = (current[jointId] ?? joint.defaultM) > (joint.minM + joint.maxM) / 2;
        return { ...current, [jointId]: isOpen ? joint.minM : joint.maxM };
      });
    },
    [manifest],
  );
  const changeLoad = (kg: number) => {
    setLoadKg(kg);
    setHeatmap(kg > 0);
    if (kg > 0) foley.current?.play('thud', FALL_S);
  };
  const shove = (direction: Push['direction'], multiplier?: number, afterLoadS?: number) => {
    setPush((last) => ({ id: (last?.id ?? 0) + 1, direction, multiplier, afterLoadS }));
    foley.current?.play('knock');
  };

  const lighting = useLighting(assembly, tab === 'try');

  const { tryIt } = manifest;
  const [pins, setPins] = useState(true);
  const [room, setRoom] = useState(tryIt !== undefined && (tryIt.scenarios[0]!.environment ?? tryIt.environment) !== 'grid');
  const [sound, setSound] = useState(false);
  const foley = useRef<Foley>(null);
  useEffect(
    () => () => {
      foley.current?.close();
      foley.current = null;
    },
    [],
  );
  const changeSound = (on: boolean) => {
    foley.current ??= createFoley();
    setSound(foley.current.setOn(on));
  };
  const slide = (move: () => void) => {
    move();
    foley.current?.play('slide');
  };

  // Use it: a load on top cannot take the drawer out, and shows the most.
  const demoZone = manifest.loadZones.find((candidate) => movingPartsAbove(manifest, candidate).size === 0);
  /** What moves by itself: the demo, or a scenario of the manifest. A new object starts it. */
  const [film, setFilm] = useState<{ moves: { atS: number; run: () => void }[]; endS: number; scenario?: true } | null>(null);
  const demo = film !== null;
  const setAllOpen = (open: boolean) =>
    slide(() => setOpenings(Object.fromEntries(joints.map((joint) => [joint.id, open ? joint.maxM : joint.minM]))));
  const startDemo = () => {
    if (demoZone) setZoneId(demoZone.id);
    changeLoad(0);
    setAllOpen(true);
    setFilm({
      moves: [
        { atS: DEMO.loadS, run: () => demoZone && changeLoad(TEST_LOAD_KG) },
        { atS: DEMO.closeS, run: () => setAllOpen(false) },
      ],
      endS: DEMO.endS,
    });
  };
  useEffect(() => {
    if (!film) return;
    const timers = [...film.moves.map(({ atS, run }) => setTimeout(run, atS * 1000)), setTimeout(() => setFilm(null), film.endS * 1000)];
    return () => timers.forEach(clearTimeout);
  }, [film]);

  // The scenarios of the manifest: the first one is on stage, and plays when it is chosen.
  const [scenario, setScenario] = useState(tryIt?.scenarios[0]);
  /** Where the scenario is played: a described place, or a scenery of the app. */
  const described = useMemo(() => placeFor(joined, scenario), [joined, scenario]);
  const scenery = scenario?.environment ?? tryIt?.environment;
  const place = room && !mounted ? described : null;
  const hand = useMemo(() => handFor(joined, scenario), [joined, scenario]);
  const [actorOn, setActorOn] = useState(true);
  /** What the actor does now; null is how the scenario first shows it. */
  const [clip, setClip] = useState<ActorClip | null>(null);
  const perform = (action: TryAction, { actions }: TryScenario) => {
    switch (action.kind) {
      case 'open-joint':
      case 'close-joint': {
        const joint = manifest.joints.find(({ id }) => id === action.jointId)!;
        return slide(() => setOpening(joint.id, jointTarget(joint, action)));
      }
      case 'set-load':
        setZoneId(action.zoneId ?? manifest.loadZones[0]?.id);
        return changeLoad(action.loadKg);
      case 'push':
        // The timers of a slow page come late, and close together: the load must still be at rest before the push.
        return shove(action.direction ?? 'side', action.multiplier, action.atS - Math.max(0, ...actions.filter(({ kind, atS }) => kind === 'set-load' && atS <= action.atS).map(({ atS }) => atS)));
      case 'actor-clip':
        return setClip(action.clip);
      case 'set-wall':
        setWall(action.wall);
        setHung(true);
        // Also when it is the same wall: it has new anchors.
        return setResetKey((key) => key + 1);
    }
  };
  const [crowd, setCrowd] = useState<Crowd>({ state: 'idle' });
  const crowdOf = useRef(scenario);
  const runCrowd = async () => {
    if (!scenario) return;
    crowdOf.current = scenario;
    setCrowd({ state: 'running' });
    const shown = await runCrowdTest(joined, scenario).then((result): Crowd => ({ state: 'done', result }), (): Crowd => ({ state: 'failed' }));
    // Another scenario may be on stage by now.
    if (crowdOf.current === scenario) setCrowd(shown);
  };
  /** What a hand will touch is cut before it comes: a fine mesh takes a second or two. */
  const cutting = useRef<AbortController | null>(null);
  const [readying, setReadying] = useState(false);
  useEffect(() => () => cutting.current?.abort(), []);
  // Also ahead of time, while the user looks around. The one that is asked for goes first.
  const ahead = useRef<AbortController | null>(null);
  useEffect(() => {
    if (tab !== 'try') return;
    const { signal } = (ahead.current = new AbortController());
    void (async () => {
      for (const one of tryIt?.scenarios ?? []) {
        const next = handFor(joined, one);
        if (next && !signal.aborted) await warmHand(joined, next, placeFor(joined, one), signal);
      }
    })();
    return () => ahead.current?.abort();
  }, [tab, joined, tryIt]);
  const stopReadying = () => {
    cutting.current?.abort();
    cutting.current = null;
    setReadying(false);
  };
  const playScenario = (next: TryScenario) => {
    stopReadying();
    const waiting = handFor(joined, next);
    if (!waiting) return startScenario(next);
    ahead.current?.abort();
    const { signal } = (cutting.current = new AbortController());
    setReadying(true);
    void warmHand(joined, waiting, placeFor(joined, next), signal).then(() => {
      if (signal.aborted) return;
      stopReadying();
      start.current(next);
    });
  };
  const startScenario = (next: TryScenario) => {
    setScenario(next);
    if (next !== scenario) {
      crowdOf.current = undefined;
      setCrowd({ state: 'idle' });
    }
    // It is tried in its own place, also when the room was taken away.
    if (tryIt!.scenarios.some(({ environment }) => environment !== undefined) || placeFor(joined, next)) setRoom((next.environment ?? tryIt!.environment) !== 'grid');
    setClip(null);
    changeLoad(0);
    setOpenings({});
    // One that says nothing of a wall is played on the floor.
    const first = next.actions.find((action) => action.kind === 'set-wall');
    setHung(first !== undefined);
    if (first) setWall(first.wall);
    // Its limits were written for the anchors of the file.
    setAnchorPick({});
    // The zone of a load is chosen when it falls: until then the drawer above it stays in place, even if every load zone sits under it.
    setZoneId(demoZone?.id);
    setResetKey((key) => key + 1);
    // The camera makes room for the actor, also when the user had moved it.
    setViewResetKey((key) => key + 1);
    setCameraMoved(false);
    setFilm({
      moves: next.actions.map((action) => ({ atS: action.atS, run: () => perform(action, next) })),
      endS: Math.max(0, ...next.actions.map(({ atS }) => atS), ...(next.events ?? []).map((event) => event.atS + ('forS' in event ? (event.forS ?? 0) : 0)), next.hand ? handEndS(next.hand) : 0) + AFTER_S,
      scenario: true,
    });
  };

  const start = useRef(startScenario);
  start.current = startScenario;

  const viewInRoom = (now?: Record<string, number>) => openInRoom(joined, manifest.id, now);

  const [checks, setChecks] = useState<Checks>({ state: 'idle' });
  const runChecks = async () => {
    setChecks({ state: 'running' });
    try {
      setChecks({ state: 'done', results: await runDesignChecks(joined) });
    } catch {
      setChecks({ state: 'failed' });
    }
  };
  /** What the user does by hand ends the demo. */
  const byHand =
    <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args) => {
      stopReadying();
      setFilm(null);
      action(...args);
    };
  const hungOtherwise = <T,>(choose: (value: T) => void) =>
    byHand((value: T) => {
      hangAgain();
      choose(value);
    });
  const restart = byHand(() => {
    changeLoad(0);
    setClip(null);
    setOpenings({});
    setResetKey((key) => key + 1);
  });

  // Inspect
  const [axis, setAxis] = useState<SectionAxis>('Off');
  const [percent, setPercent] = useState(50);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Prep & Cuts shows the boards once the timeline is there, and the finished piece otherwise.
  const onBench = stage?.phase === 'stock' || stage?.phase === 'cut';
  const stageView = stage && { timeline, index: stageIndex, plan, system: store.system, clock: stageClock, heldS, seek, onGroup: setGroup, print: printed ? { printer, onLayer: setLayer, ...printChecks?.scene } : undefined, laser: lasered ? { machine, onProgress: setProgress } : undefined, onWallProgress: setWallShare };
  const showTimeline = tab === 'build' && buildView !== 'bom' && !live && stage !== undefined && schedule !== undefined;

  const view: SceneView = live
    ? { kind: 'live', drawingId: live.drawingId }
    : tab === 'build'
      ? showCuts
        ? { kind: 'build', stepIndex: lastStep + 1, explode: 0, showGhost: false, highlight, onPick: setPickedId, stage: onBench ? stageView : undefined }
        : buildView === 'bom'
          ? { kind: 'build', stepIndex: lastStep + 1, explode, showGhost, highlight: null }
          : { kind: 'build', stepIndex, explode: stage && stage.phase !== 'assemble' ? 0 : explode, showGhost, highlight: null, stage: stageView }
      : tab === 'try'
        ? {
            kind: 'try', resetKey, loadKg, zone, heatmap: heatmap && loadKg > 0, removed, openings, push, room,
            // Nothing to press while a scenario plays.
            pins: pins && !film?.scenario,
            environment: scenery,
            place,
            script: film?.scenario ? scenario : undefined,
            hand,
            actor: actorOn ? (scenario?.actor ?? null) : null,
            clip: clip ?? undefined,
            onToggleJoint: byHand((jointId) => slide(() => toggleJoint(jointId))),
            onDragJoint: byHand(setOpening),
            onSnapJoint: () => foley.current?.play('slide'),
            onToggleLoad: byHand(() => {
              hangAgain();
              changeLoad(loadKg > 0 ? 0 : TEST_LOAD_KG);
            }),
            onPushFromSide: byHand(() => shove('side', pushShareOf(manifest))),
            onTilt: setTiltDeg,
            onHeld: setHeld,
            wall: mounted,
            lamps: lighting?.lamps,
            fallen,
            onPullOut: () => {
              setFallen(true);
              foley.current?.play('crack');
            },
          }
        : { kind: 'inspect', axis, percent, selectedId, onSelect: setSelectedId };

  const step = manifest.steps[stepIndex];
  const summary =
    tab === 'build'
      ? buildView === 'bom'
        ? 'BOM'
        : buildView === 'cuts'
          ? 'Prep & Cuts'
          : stage && stage.phase !== 'assemble'
            ? stage.title
            : step
              ? `${twoDigits(stepIndex + 1)} ${step.title}`
              : 'Guide'
      : tab === 'try'
        ? 'Physics and load test'
        : 'Section and parts';

  return (
    <div className="app" data-view={live ? 'live' : showCuts ? 'cuts' : tab}
      data-timeline={showTimeline || undefined}>
      <header className="topbar">
        <div className="brand">
          <Logo />
          <h1>workshop</h1>
        </div>
        <ProjectPicker
          name={live ? live.name : manifest.name}
          title={manifest.subtitle}
          on={assembly.source !== 'built-in' || live !== null}
          demoId={live ? null : demoId}
          onDemo={onDemo}
        />
        <Tabs
          current={tab}
          withScene={onScene !== undefined}
          onTab={(id) => {
            if (id === 'scene') return onScene?.();
            setTab(id);
            onTab(id);
            setFilm(null);
            setPreviewId(null);
            onLeaveLive();
          }}
        />
        <button type="button" className="button connect" aria-label="Connect ClassCAD" onClick={onConnect}>
          <Plug aria-hidden="true" />
          <span>{connected ? 'ClassCAD connected' : 'Connect ClassCAD'}</span>
        </button>
        <button
          type="button"
          className="button icon theme"
          aria-label="Dark theme"
          aria-pressed={theme === 'dark'}
          onClick={toggleTheme}
        >
          <Contrast aria-hidden="true" />
        </button>
      </header>

      <main className="stage">
        <Workbench
          assembly={assembly}
          view={view}
          viewResetKey={viewResetKey}
          onCameraMoved={setCameraMoved}
          theme={theme}
        />
        <p className="source">{live ? `Live: ${live.name}` : SOURCE_LABEL[assembly.source]}</p>
        {cameraMoved && (
          <button
            type="button"
            className="button reset-view"
            aria-label="Reset view"
            onClick={() => {
              setViewResetKey((key) => key + 1);
              setCameraMoved(false);
            }}
          >
            <RotateCcw aria-hidden="true" />
            <span>Reset view</span>
          </button>
        )}
        {tab === 'try' && !live && (
          <TryDock
            demo={demo}
            canDemo={joints.length > 0 || demoZone !== undefined}
            onDemo={() => (demo ? setFilm(null) : startDemo())}
            onShake={byHand(() => shove('shake'))}
            onRestart={restart}
            room={room}
            onRoom={(on) => {
              setRoom(on);
              // The physics has no place either.
              if (described) restart();
            }}
            sound={sound}
            onSound={changeSound}
            pins={pins}
            onPins={setPins}
            actor={scenario?.actor ? actorOn : null}
            onActor={setActorOn}
          />
        )}
      </main>
      {showTimeline && (
        <BuildTimelineBar
          timeline={timeline}
          index={stageIndex}
          onStage={goToStage}
          schedule={schedule}
          group={group}
          manifest={manifest}
          plan={plan}
          system={store.system}
          playing={filming}
          heldS={heldS}
          fromS={fromS}
          onPlaying={changeFilming}
          readout={readout}
        />
      )}
      {tab === 'try' && !live && (
        <LoadHud manifest={manifest} zone={zone} loadKg={loadKg} heatmap={heatmap} tiltDeg={tiltDeg} held={held} results={checks.state === 'done' ? checks.results : null} anchors={anchors} fallen={fallen} />
      )}

      <aside className={panelOpen ? 'panel' : 'panel closed'} aria-label={TABS.find(({ id }) => id === tab)!.label}>
        <button
          type="button"
          className="panel-handle"
          aria-expanded={panelOpen}
          aria-controls="panel-content"
          onClick={() => setPanelOpen(!panelOpen)}
        >
          <span>{summary}</span>
          {panelOpen ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
        </button>
        <div className="panel-content" id="panel-content" ref={panelContent}>
          {live ? (
            <div className="panel-section stack">
              <p>Showing the live ClassCAD session. It follows every change made in ClassCAD.</p>
              <button type="button" className="button wide" onClick={onLeaveLive}>
                Back to {manifest.name}
              </button>
            </div>
          ) : tab === 'build' ? (
            <BuildPanel
              cuts={
                <PrepCutsPanel
                  manifest={manifest}
                  plan={plan}
                  store={store}
                  onStore={setStoreId}
                  savings={savings}
                  saving={saving}
                  onSaving={setSaving}
                  pickedId={pickedId}
                  previewId={previewId}
                  onPick={setPickedId}
                  onPreview={setPreviewId}
                  done={done}
                  onDone={setDone}
                />
              }
              manifest={manifest}
              view={buildView}
              onView={changeBuildView}
              stepIndex={stepIndex}
              onStep={(index) => {
                setPlaying(false);
                setFilming(false);
                setStepIndex(Math.min(lastStep, Math.max(0, index)));
              }}
              playing={playing}
              onPlaying={changePlaying}
              explode={explode}
              onExplode={setExplode}
              showGhost={showGhost}
              onShowGhost={setShowGhost}
              stage={stage}
              schedule={schedule}
              group={group}
              onGroup={(index) => {
                setPlaying(false);
                setFilming(false);
                setHeldS(null);
                setSeek({ group: index });
              }}
              plan={plan}
              store={store}
              onStore={setStoreId}
              print={print}
              laser={laser}
              joinery={hasTiers ? { tier, onTier: changeTier, facts: joineryFacts(joined.manifest, tier) } : undefined}
              wall={wallBuild}
              onRoom={() => viewInRoom()}
            />
          ) : tab === 'try' ? (
            <TryPanel
              checks={
                tryIt &&
                scenario && (
                  <DesignChecks
                    scenarios={tryIt.scenarios}
                    scenario={scenario}
                    onPlay={playScenario}
                    checks={checks}
                    onRun={() => void runChecks()}
                    readying={readying}
                    crowd={<CrowdTest crowd={crowd} onRun={() => void runCrowd()} varies={whatVaries(joined, scenario)} hand={scenario.hand !== undefined} />}
                  />
                )
              }
              place={place && <PlaceCard manifest={manifest} place={place} scenario={scenario} />}
              lighting={lighting?.controls}
              manifest={manifest}
              joints={joints}
              openings={openings}
              onOpening={byHand((jointId, value) => {
                hangAgain();
                slide(() => setOpening(jointId, value));
              })}
              removed={removed}
              loadKg={loadKg}
              onLoad={byHand((kg) => {
                hangAgain();
                changeLoad(kg);
              })}
              mounting={
                wall && {
                  hung,
                  onHung: byHand(setHung),
                  onWall: hungOtherwise(setWall),
                  onSize: hungOtherwise((size) => setAnchorPick((now) => ({ ...now, size }))),
                  onCount: hungOtherwise((count) => setAnchorPick((now) => ({ ...now, count }))),
                }
              }
              zone={zone}
              onZone={byHand(setZoneId)}
              heatmap={heatmap}
              onHeatmap={setHeatmap}
              pushFrom={pushFrom}
              onPushFrom={setPushFrom}
              onPush={byHand(() => shove(pushFrom, pushShareOf(manifest)))}
              onReset={byHand(() => setResetKey((key) => key + 1))}
              onRoom={() => viewInRoom(openings)}
            />
          ) : (
            <InspectPanel
              manifest={manifest}
              axis={axis}
              onAxis={setAxis}
              percent={percent}
              onPercent={setPercent}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onRoom={() => viewInRoom()}
            />
          )}
          {assembly.notice && !live && <p className="notice">{assembly.notice}</p>}
        </div>
      </aside>
    </div>
  );
}
