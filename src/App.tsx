import { useEffect, useState } from 'react';
import { ArchiveSave, ChassisId, CrtMode, GameMode, KeyBindings, MaterialBag, MultiplayerSubMode, RunSummary, ScreenView, TrialId, VisualSettings } from './types/game';
import { generateRandomSeedCode, getDailySeedCode } from './engine/rng';
import {
  applyRunResultToArchive,
  canAffordBodyReconstruction,
  loadArchive,
  loadVisualSettings,
  markCinematicSeen,
  payBodyReconstruction,
  recordBuiltElevator,
  saveArchive,
  saveVisualSettings,
  selectOperatorChassis,
} from './storage/archive';
import { loadKeyBindings, saveKeyBindings } from './storage/controls';
import { soundEngine } from './engine/audio';
import { TitleScreen } from './components/TitleScreen';
import { GameCanvas } from './components/GameCanvas';
import { MultiplayerArena } from './components/MultiplayerArena';
import { ArchiveHub } from './components/ArchiveHub';
import { CinematicIntro } from './components/CinematicIntro';

function readRoomInviteFromUrl(): { room?: string; subMode?: MultiplayerSubMode } {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const r = params.get('room')?.trim();
  const mp = params.get('mp')?.trim() as MultiplayerSubMode | undefined;
  return {
    room: r || undefined,
    subMode: mp === 'COOP' || mp === 'VERSUS_SURVIVAL' || mp === 'VERSUS_TIMED' ? mp : undefined,
  };
}

export default function App() {
  const initialInvite = readRoomInviteFromUrl();
  const [visualSettings, setVisualSettings] = useState<VisualSettings>(() => loadVisualSettings());
  const [screen, setScreen] = useState<ScreenView>(() =>
    initialInvite.room ? 'DUEL' : visualSettings.skipIntro ? 'TITLE' : 'INTRO'
  );
  const [inviteRoomCode] = useState<string | undefined>(initialInvite.room);
  const [inviteSubMode] = useState<MultiplayerSubMode | undefined>(initialInvite.subMode);
  const [archiveInitialTab, setArchiveInitialTab] = useState<'SHOP' | 'CHASSIS' | 'ARTIFACTS'>('SHOP');
  const [mode, setMode] = useState<GameMode>('CAMPAIGN');
  const [seed, setSeed] = useState<string>(() => generateRandomSeedCode());
  const [seedLocked, setSeedLocked] = useState(false);
  const [isDaily, setIsDaily] = useState(false);
  const [ascension, setAscension] = useState(1);
  const [startDepth, setStartDepth] = useState(0);
  const [reconstructedFromElevator, setReconstructedFromElevator] = useState(false);
  const [trialId, setTrialId] = useState<TrialId>('GRAVEL_AVALANCHE');
  const [runCounter, setRunCounter] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [archive, setArchive] = useState<ArchiveSave>(() => loadArchive());
  const [keyBindings, setKeyBindings] = useState<KeyBindings>(() => loadKeyBindings());
  const [tutorialEnabled, setTutorialEnabled] = useState<boolean>(() => !loadArchive().tutorialCompleted);

  useEffect(() => {
    soundEngine.setMusicVolume(visualSettings.musicVolume ?? 0.78);
    soundEngine.setSfxVolume(visualSettings.sfxVolume ?? 0.9);
  }, [visualSettings.musicVolume, visualSettings.sfxVolume]);

  useEffect(() => {
    if (screen !== 'TITLE' && screen !== 'ARCHIVE' && screen !== 'INTRO') return;
    const timer = window.setInterval(() => {
      soundEngine.tickMenuMusic();
    }, 35);
    return () => window.clearInterval(timer);
  }, [screen]);

  const cycleCrtMode = () => {
    const order: CrtMode[] = ['SUBTLE', 'ARCADE', 'OFF'];
    const nextMode = order[(order.indexOf(visualSettings.crtMode) + 1) % order.length];
    const next = { ...visualSettings, crtMode: nextMode };
    setVisualSettings(next);
    saveVisualSettings(next);
  };

  const updateVisualSettings = (next: VisualSettings) => {
    setVisualSettings(next);
    saveVisualSettings(next);
  };

  const updateKeyBindings = (next: KeyBindings) => {
    setKeyBindings(next);
    saveKeyBindings(next);
  };

  const dailyInfo = getDailySeedCode();

  const toggleSound = () => {
    soundEngine.init();
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundEngine.setEnabled(next);
  };

  const handleToggleDaily = () => {
    if (!isDaily) {
      setIsDaily(true);
      setSeed(dailyInfo.seed);
      setMode('ENDLESS');
    } else {
      setIsDaily(false);
      setSeedLocked(false);
      setSeed(generateRandomSeedCode());
    }
  };

  const resolveRunSeed = () => {
    if (isDaily || mode === 'SPRINT_500' || (seedLocked && seed.trim().length > 0)) return;
    setSeed(generateRandomSeedCode());
  };

  const launchCampaignAtDepth = (requestedDepth: number, latestArchive: ArchiveSave = archive) => {
    soundEngine.init();
    resolveRunSeed();
    if (requestedDepth > 0 && (latestArchive.unlockedElevators || []).includes(requestedDepth)) {
      const paid = payBodyReconstruction(latestArchive, requestedDepth);
      if (paid) {
        setArchive(paid);
        setStartDepth(requestedDepth);
        setReconstructedFromElevator(true);
        setRunCounter((c) => c + 1);
        setScreen('PLAYING');
        return;
      }
    }
    setStartDepth(0);
    setReconstructedFromElevator(false);
    setRunCounter((c) => c + 1);
    setScreen('PLAYING');
  };

  const handleStartGame = () => {
    soundEngine.init();
    if (mode === 'DUEL') {
      resolveRunSeed();
      setReconstructedFromElevator(false);
      setRunCounter((c) => c + 1);
      setScreen('DUEL');
      return;
    }
    if (mode === 'CAMPAIGN') {
      launchCampaignAtDepth(startDepth, archive);
      return;
    }
    resolveRunSeed();
    setReconstructedFromElevator(false);
    setRunCounter((c) => c + 1);
    setScreen('PLAYING');
  };

  const handleFinishRun = (summary: RunSummary, discoveredCodex: string[]): string[] => {
    const { updated, newUnlocks } = applyRunResultToArchive(
      archive,
      summary,
      discoveredCodex,
      isDaily,
      dailyInfo.dateStr
    );
    setArchive(updated);
    return newUnlocks;
  };

  const handleTutorialComplete = () => {
    setTutorialEnabled(false);
    setArchive((prev) => {
      if (prev.tutorialCompleted) return prev;
      const updated = { ...prev, tutorialCompleted: true };
      saveArchive(updated);
      return updated;
    });
  };

  if (screen === 'INTRO') {
    return (
      <CinematicIntro
        archive={archive}
        soundEnabled={soundEnabled}
        onFinish={() => setScreen('TITLE')}
        onSkipForever={() => {
          updateVisualSettings({ ...visualSettings, skipIntro: true });
          setScreen('TITLE');
        }}
      />
    );
  }

  if (screen === 'PLAYING') {
    return (
      <GameCanvas
        key={runCounter}
        mode={mode}
        seed={mode === 'SPRINT_500' ? 'SPR-500' : seed}
        chassis={archive.selectedChassis}
        ascension={ascension}
        startDepth={mode === 'CAMPAIGN' ? startDepth : 0}
        reconstructedFromElevator={mode === 'CAMPAIGN' && startDepth > 0 && reconstructedFromElevator}
        trialId={mode === 'TRIAL' ? trialId : undefined}
        skipSeenDialogues={archive.skipSeenDialogues}
        enableTutorial={tutorialEnabled}
        onTutorialComplete={handleTutorialComplete}
        archive={archive}
        visualSettings={visualSettings}
        onCycleCrtMode={cycleCrtMode}
        onUpdateVisualSettings={updateVisualSettings}
        keyBindings={keyBindings}
        onUpdateKeyBindings={updateKeyBindings}
        soundEnabled={soundEnabled}
        onToggleSound={toggleSound}
        onFinishRun={handleFinishRun}
        onElevatorBuilt={(depth, archiveIsoSpent, archiveMatSpent, isCorporateFunded) => {
          setArchive((prev) => {
            const next = recordBuiltElevator(prev, depth, archiveIsoSpent, archiveMatSpent, isCorporateFunded);
            saveArchive(next);
            return next;
          });
        }}
        onCinematicSeen={(id) => {
          setArchive((prev) => {
            const next = markCinematicSeen(prev, id);
            saveArchive(next);
            return next;
          });
        }}
        onContinueFromElevator={(depth) => launchCampaignAtDepth(depth, archive)}
        onExitToTitle={() => setScreen('TITLE')}
        onGoToArchive={() => {
          setArchiveInitialTab('SHOP');
          setScreen('ARCHIVE');
        }}
        onRestartRun={() => {
          if (mode === 'CAMPAIGN') {
            launchCampaignAtDepth(startDepth, archive);
          } else {
            resolveRunSeed();
            setReconstructedFromElevator(false);
            setRunCounter((c) => c + 1);
          }
        }}
      />
    );
  }

  if (screen === 'DUEL') {
    return (
      <MultiplayerArena
        key={runCounter}
        seed={seed}
        chassis={archive.selectedChassis}
        archive={archive}
        visualSettings={visualSettings}
        initialRoomCode={inviteRoomCode}
        initialSubMode={inviteSubMode}
        onCycleCrtMode={cycleCrtMode}
        soundEnabled={soundEnabled}
        onToggleSound={toggleSound}
        onExit={() => setScreen('TITLE')}
      />
    );
  }

  if (screen === 'ARCHIVE') {
    return (
      <ArchiveHub
        archive={archive}
        initialTab={archiveInitialTab}
        onUpdateArchive={setArchive}
        onBack={() => setScreen('TITLE')}
        onLaunchRun={handleStartGame}
        onLaunchChapter={(depth) => {
          if (depth > 0 && !canAffordBodyReconstruction(archive, depth)) return;
          setMode('CAMPAIGN');
          launchCampaignAtDepth(depth, archive);
        }}
      />
    );
  }

  return (
    <TitleScreen
      mode={mode}
      onSelectMode={(m) => {
        setMode(m);
        if (m !== 'ENDLESS') setIsDaily(false);
      }}
      trialId={trialId}
      onSelectTrial={setTrialId}
      seed={seed}
      onChangeSeed={(val) => {
        setSeed(val);
        setSeedLocked(true);
      }}
      onRandomSeed={() => setSeed(generateRandomSeedCode())}
      seedLocked={seedLocked}
      onToggleSeedLock={() => setSeedLocked((v) => !v)}
      isDaily={isDaily}
      onToggleDaily={handleToggleDaily}
      ascension={ascension}
      onChangeAscension={setAscension}
      startDepth={startDepth}
      onChangeStartDepth={setStartDepth}
      archive={archive}
      tutorialEnabled={tutorialEnabled}
      onToggleTutorial={() => setTutorialEnabled((v) => !v)}
      onToggleSkipDialogues={() => {
        const next = { ...archive, skipSeenDialogues: !archive.skipSeenDialogues };
        saveArchive(next);
        setArchive(next);
      }}
      soundEnabled={soundEnabled}
      onToggleSound={toggleSound}
      visualSettings={visualSettings}
      onUpdateVisualSettings={updateVisualSettings}
      keyBindings={keyBindings}
      onUpdateKeyBindings={updateKeyBindings}
      onSelectChassis={(id: ChassisId) => {
        setArchive(selectOperatorChassis(archive, id));
      }}
      onStartGame={handleStartGame}
      onOpenArchive={() => {
        setArchiveInitialTab('SHOP');
        setScreen('ARCHIVE');
      }}
      onOpenCharacters={() => {
        setArchiveInitialTab('CHASSIS');
        setScreen('ARCHIVE');
      }}
      onOpenArtifacts={() => {
        setArchiveInitialTab('ARTIFACTS');
        setScreen('ARCHIVE');
      }}
    />
  );
}
