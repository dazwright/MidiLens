/**
 * @file LibraryModal.tsx
 * @description High-performance MIDI Library Organiser modal designed to browse,
 * filter, tag, favourite, and search large scanned MIDI collections (30,000+ files)
 * by folder hierarchy, inferred musical category, key, BPM, and custom tags.
 * Pre-indexes static file metadata when opened and paginates visible rows to
 * keep UI interactions instantaneous.
 */
import React, { useState, useMemo } from 'react';
import { ScannedMidiFile, LibraryFileMeta } from '../types';
import { inferHintsFromFilename } from '../midiTransform';
import { getNoteName } from '../keyDetection';
import {
  FolderSearch,
  Search,
  FolderOpen,
  FileMusic,
  X,
  Folder,
  FolderTree,
  Tag,
  ArrowUpDown,
  Dices,
  ChevronRight,
  Layers,
  Sparkles,
  Info,
  Plus,
  RefreshCw,
  Star,
  AudioWaveform,
  Piano,
  Music2,
  Drum,
  Repeat,
} from 'lucide-react';

/**
 * Returns the stable, privacy-safe lookup key used to associate favourites,
 * tags, and detected metadata with a scanned MIDI file.
 */
export function getLibraryFileKey(file: ScannedMidiFile): string {
  // Never persist raw OS home/username paths into metadata keys; rely on relative pack path + filename
  return file.relativePath || file.name;
}

/** Suggested quick-pick tags shown inside the inline tag editor. */
const PRESET_CUSTOM_TAGS = ['House', 'Trap', 'Chill', 'Melodic', 'Dark', 'Uplifting', 'Acid', 'Lo-Fi', 'Neo-Soul'];
/** Shared empty array sentinel to avoid per-row allocations when a file has no tags. */
const EMPTY_TAGS: string[] = [];
/** Locale-aware natural sorter (e.g., `Loop 2` before `Loop 10`). */
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Props for the {@link LibraryModal} MIDI library organiser. */
interface LibraryModalProps {
  /** Controls modal visibility. */
  isOpen: boolean;
  /** Callback to close the modal. */
  onClose: () => void;
  /** Complete flat array of scanned MIDI file entries. */
  scannedFiles: ScannedMidiFile[];
  /** Previously scanned native folder paths (JUCE mode) for display/rescanning. */
  savedFolderPaths?: string[];
  /** Map of `fileKey -> LibraryFileMeta` (favourites, custom tags, detected key/BPM). */
  libraryMeta?: Record<string, LibraryFileMeta>;
  /** Current plugin scale root pitch class (0–11) for "Match Current Scale" filtering. */
  projectKeyRoot?: number;
  /** Current project tempo in BPM for "Near Project (±10)" filtering. */
  projectBpm?: number;
  /** Toggles favourite status for a file key. */
  onToggleFavorite?: (fileKey: string) => void;
  /** Adds a custom tag to a file key. */
  onAddTag?: (fileKey: string, tag: string) => void;
  /** Removes a custom tag from a file key. */
  onRemoveTag?: (fileKey: string, tag: string) => void;
  /** Loads the selected MIDI file into the active Piano Roll. */
  onSelectFile: (file: ScannedMidiFile, originalIndex: number) => void;
  /** Index of the currently loaded file in `scannedFiles` (or `-1`). */
  activeFileIndex: number;
  /** Opens the native/browser directory picker to add folders. */
  onScanFolderClick: () => void;
  /** Re-scans remembered native folders for newly added MIDI files. */
  onRescanFolders?: () => void;
  /** Clears all scanned files and remembered folder paths from the library. */
  onClearLibrary?: () => void;
  /** True while a folder scan is currently in progress. */
  isScanning: boolean;
}

/** Top-level browsing tab in the Library Organiser. */
type ViewMode = 'explorer' | 'categories' | 'favorites' | 'all';
/** Sort order applied to the filtered file list. */
type SortOption = 'name-asc' | 'name-desc' | 'folder-asc' | 'size-desc' | 'size-asc' | 'fav-first';
/** Tempo range filter bucket. */
type BpmRangeFilter = 'ALL' | 'LT_100' | '100_120' | '120_135' | 'GT_135' | 'MATCH_BPM';

/** Tree node structure representing a directory within a scanned MIDI pack. */
export interface FolderNode {
  path: string;
  name: string;
  filesCount: number;
  subfolders: FolderNode[];
  fileIndexes: number[];
}

/**
 * Infers a high-level musical role category (`Bass`, `Chords & Keys`,
 * `Melody & Lead`, `Drums & Rhythm`, `Arps & Sequences`, or
 * `General / Uncategorized`) from keywords in the file's path and filename.
 */
export function detectCategoryTag(relativePath: string, name: string): string {
  const full = `${relativePath} ${name}`.toLowerCase();
  if (/\b(bass|sub|808|low|bottom|root)\b/i.test(full)) return 'Bass';
  if (/\b(chord|prog|key|keys|piano|pad|stab|rhodes|clav|organ|voicing)\b/i.test(full)) return 'Chords & Keys';
  if (/\b(melody|lead|hook|riff|solo|synth|vocal|theme|topline|counter)\b/i.test(full)) return 'Melody & Lead';
  if (/\b(drum|perc|hat|snare|kick|beat|groove|rhythm|fill|percussion|toploop)\b/i.test(full)) return 'Drums & Rhythm';
  if (/\b(arp|arpeggio|seq|sequence|run|pattern|ostinato)\b/i.test(full)) return 'Arps & Sequences';
  return 'General / Uncategorized';
}

/** Maps a musical category label to its matching Lucide icon element. */
function renderCategoryIcon(category: string, isSelected: boolean): React.ReactNode {
  const iconClass = `w-3.5 h-3.5 shrink-0 ${
    isSelected ? 'text-amber-400' : 'text-slate-400 group-hover:text-amber-300'
  } transition-colors`;
  switch (category) {
    case 'Bass':
      return <AudioWaveform className={iconClass} />;
    case 'Chords & Keys':
      return <Piano className={iconClass} />;
    case 'Melody & Lead':
      return <Music2 className={iconClass} />;
    case 'Drums & Rhythm':
      return <Drum className={iconClass} />;
    case 'Arps & Sequences':
      return <Repeat className={iconClass} />;
    default:
      return <Folder className={iconClass} />;
  }
}

/**
 * Full-screen modal organiser for exploring, searching, tagging, and loading
 * local MIDI pack libraries.
 */
export const LibraryModal: React.FC<LibraryModalProps> = ({
  isOpen,
  onClose,
  scannedFiles,
  savedFolderPaths = [],
  libraryMeta = {},
  projectKeyRoot = 0,
  projectBpm = 120,
  onToggleFavorite,
  onAddTag,
  onRemoveTag,
  onSelectFile,
  activeFileIndex,
  onScanFolderClick,
  onRescanFolders,
  onClearLibrary,
  isScanning,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('explorer');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [selectedKeyFilter, setSelectedKeyFilter] = useState<string>('ALL');
  const [bpmFilter, setBpmFilter] = useState<BpmRangeFilter>('ALL');
  const [sortOption, setSortOption] = useState<SortOption>('name-asc');
  const [visibleCount, setVisibleCount] = useState(60);
  const [editingTagsKey, setEditingTagsKey] = useState<string | null>(null);
  const [newTagInput, setNewTagInput] = useState('');

  // Pre-index static per-file attributes (key/BPM filename hints, category, folder, lowercase search fields)
  // only when the modal opens or the scanned file list changes so typing search queries stays instant on 30k+ files
  const { folderList, folderIndexMap, categoryMap, categoryList, indexedFiles, fileKeySet } = useMemo(() => {
    if (!isOpen) {
      return {
        folderList: [] as { folderPath: string; folderName: string; fileIndexes: number[] }[],
        folderIndexMap: {} as Record<string, number[]>,
        categoryMap: {} as Record<string, number[]>,
        categoryList: [] as string[],
        indexedFiles: [] as {
          file: ScannedMidiFile;
          fileKey: string;
          originalIndex: number;
          inferredBpm?: number;
          inferredRoot?: number;
          inferredIsMinor?: boolean;
          inferredKeyLabel?: string;
          inferredKeyLower: string;
          category: string;
          folderPath: string;
          nameLower: string;
          relPathLower: string;
        }[],
        fileKeySet: new Set<string>(),
      };
    }

    const fMap: Record<string, { folderPath: string; folderName: string; fileIndexes: number[] }> = {};
    const fIndexMap: Record<string, number[]> = {};
    const cMap: Record<string, number[]> = {
      'Bass': [],
      'Chords & Keys': [],
      'Melody & Lead': [],
      'Drums & Rhythm': [],
      'Arps & Sequences': [],
      'General / Uncategorized': [],
    };
    const keySet = new Set<string>();

    const indexed = scannedFiles.map((file, idx) => {
      const lastSlash = file.relativePath.lastIndexOf('/');
      const folderPath = lastSlash > 0 ? file.relativePath.slice(0, lastSlash) : 'Root Folder';
      let folderName = 'Root Folder';
      if (lastSlash > 0) {
        const prevSlash = folderPath.lastIndexOf('/');
        folderName = prevSlash >= 0 ? folderPath.slice(prevSlash + 1) : folderPath;
      }

      if (!fMap[folderPath]) {
        const indexes: number[] = [];
        fMap[folderPath] = { folderPath, folderName, fileIndexes: indexes };
        fIndexMap[folderPath] = indexes;
      }
      fMap[folderPath].fileIndexes.push(idx);

      const category = detectCategoryTag(file.relativePath, file.name);
      if (!cMap[category]) cMap[category] = [];
      cMap[category].push(idx);

      const inferred = inferHintsFromFilename(file.name, file.relativePath);
      const fileKey = getLibraryFileKey(file);
      keySet.add(fileKey);

      return {
        file,
        fileKey,
        originalIndex: idx,
        inferredBpm: inferred.bpm,
        inferredRoot: inferred.rootPitch,
        inferredIsMinor: inferred.isMinor,
        inferredKeyLabel: inferred.keyLabel,
        inferredKeyLower: inferred.keyLabel ? inferred.keyLabel.toLowerCase() : '',
        category,
        folderPath,
        nameLower: file.name.toLowerCase(),
        relPathLower: file.relativePath.toLowerCase(),
      };
    });

    const fList = Object.values(fMap).sort((a, b) => NAME_COLLATOR.compare(a.folderPath, b.folderPath));
    const cList = Object.keys(cMap).filter((cat) => cMap[cat].length > 0);

    return {
      folderList: fList,
      folderIndexMap: fIndexMap,
      categoryMap: cMap,
      categoryList: cList,
      indexedFiles: indexed,
      fileKeySet: keySet,
    };
  }, [isOpen, scannedFiles]);

  // Collect custom tags & count favorites by scanning only libraryMeta entries present in the library
  const { allCustomTags, favoritesCount } = useMemo(() => {
    if (!isOpen) return { allCustomTags: EMPTY_TAGS, favoritesCount: 0 };
    const tagSet = new Set<string>();
    let favs = 0;
    const metaKeys = Object.keys(libraryMeta);
    for (let i = 0; i < metaKeys.length; i++) {
      const k = metaKeys[i];
      if (!fileKeySet.has(k)) continue;
      const meta = libraryMeta[k];
      if (meta?.favorite) favs++;
      if (meta?.tags) {
        for (let t = 0; t < meta.tags.length; t++) tagSet.add(meta.tags[t]);
      }
    }
    return {
      allCustomTags: Array.from(tagSet).sort(NAME_COLLATOR.compare),
      favoritesCount: favs,
    };
  }, [isOpen, fileKeySet, libraryMeta]);

  // Single-pass filter over precomputed index slices with zero per-file object cloning
  const processedFiles = useMemo(() => {
    if (!isOpen || indexedFiles.length === 0) return [];

    // Start from the narrowest precomputed index list when a folder or category is selected
    let candidateIndexes: number[] | null = null;
    if (viewMode === 'explorer' && selectedFolder !== 'ALL') {
      candidateIndexes = folderIndexMap[selectedFolder] || [];
    } else if (viewMode === 'categories' && selectedCategory !== 'ALL') {
      candidateIndexes = categoryMap[selectedCategory] || [];
    }

    const q = searchQuery.trim().toLowerCase();
    const hasQuery = q.length > 0;
    const filterFavOnly = viewMode === 'favorites';
    const filterTag = selectedTag !== 'ALL';
    const targetKeyRoot =
      selectedKeyFilter === 'MATCH_PROJECT'
        ? projectKeyRoot
        : selectedKeyFilter !== 'ALL'
        ? parseInt(selectedKeyFilter, 10)
        : NaN;
    const hasKeyFilter = !isNaN(targetKeyRoot);
    const hasBpmFilter = bpmFilter !== 'ALL';

    const matched: typeof indexedFiles = [];
    const totalCandidates = candidateIndexes ? candidateIndexes.length : indexedFiles.length;

    for (let i = 0; i < totalCandidates; i++) {
      const entry = candidateIndexes ? indexedFiles[candidateIndexes[i]] : indexedFiles[i];
      if (!entry) continue;

      const savedMeta = libraryMeta[entry.fileKey];
      const isFav = Boolean(savedMeta?.favorite);
      if (filterFavOnly && !isFav) continue;

      const tags = savedMeta?.tags || EMPTY_TAGS;
      if (filterTag && !tags.includes(selectedTag)) continue;

      if (hasKeyFilter) {
        const rootPitch = savedMeta?.detectedRoot ?? entry.inferredRoot;
        if (rootPitch !== targetKeyRoot) continue;
      }

      if (hasBpmFilter) {
        const bpm = savedMeta?.bpm ?? entry.file.bpm ?? entry.inferredBpm;
        if (bpm === undefined) continue;
        if (bpmFilter === 'LT_100' && !(bpm < 100)) continue;
        if (bpmFilter === '100_120' && !(bpm >= 100 && bpm <= 120)) continue;
        if (bpmFilter === '120_135' && !(bpm > 120 && bpm <= 135)) continue;
        if (bpmFilter === 'GT_135' && !(bpm > 135)) continue;
        if (bpmFilter === 'MATCH_BPM' && Math.abs(bpm - projectBpm) > 10) continue;
      }

      if (hasQuery) {
        let hit = entry.nameLower.includes(q) || entry.relPathLower.includes(q);
        if (!hit && tags.length > 0) {
          for (let t = 0; t < tags.length; t++) {
            if (tags[t].toLowerCase().includes(q)) {
              hit = true;
              break;
            }
          }
        }
        if (!hit) {
          const keyLower = savedMeta?.detectedKey ? savedMeta.detectedKey.toLowerCase() : entry.inferredKeyLower;
          if (keyLower && keyLower.includes(q)) hit = true;
        }
        if (!hit) continue;
      }

      matched.push(entry);
    }

    matched.sort((a, b) => {
      switch (sortOption) {
        case 'fav-first': {
          const favA = Boolean(libraryMeta[a.fileKey]?.favorite);
          const favB = Boolean(libraryMeta[b.fileKey]?.favorite);
          if (favA !== favB) return favA ? -1 : 1;
          return a.nameLower < b.nameLower ? -1 : a.nameLower > b.nameLower ? 1 : 0;
        }
        case 'name-asc':
          return a.nameLower < b.nameLower ? -1 : a.nameLower > b.nameLower ? 1 : 0;
        case 'name-desc':
          return b.nameLower < a.nameLower ? -1 : b.nameLower > a.nameLower ? 1 : 0;
        case 'folder-asc':
          if (a.folderPath !== b.folderPath) {
            return a.folderPath < b.folderPath ? -1 : 1;
          }
          return a.nameLower < b.nameLower ? -1 : a.nameLower > b.nameLower ? 1 : 0;
        case 'size-desc':
          return b.file.sizeBytes - a.file.sizeBytes;
        case 'size-asc':
          return a.file.sizeBytes - b.file.sizeBytes;
        default:
          return 0;
      }
    });

    return matched;
  }, [
    isOpen,
    indexedFiles,
    folderIndexMap,
    categoryMap,
    libraryMeta,
    searchQuery,
    selectedFolder,
    selectedCategory,
    selectedTag,
    selectedKeyFilter,
    bpmFilter,
    projectKeyRoot,
    projectBpm,
    sortOption,
    viewMode,
  ]);

  if (!isOpen) return null;

  /** Picks and loads a random MIDI file from the currently filtered result set. */
  const handleRandomFromCurrentView = () => {
    if (processedFiles.length === 0) return;
    const rand = Math.floor(Math.random() * processedFiles.length);
    const chosen = processedFiles[rand];
    onSelectFile(chosen.file, chosen.originalIndex);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5 animate-in fade-in duration-150">
      <div className="w-full max-w-5xl bg-[#181a22] border border-slate-700/80 rounded-2xl overflow-hidden shadow-2xl flex flex-col h-[88vh] max-h-[850px]">
        {/* Header Bar */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#12141c] border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-amber-400">
              <FolderSearch className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white font-mono tracking-wide flex items-center gap-2">
                SCANNED MIDI ORGANISER
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">
                  {scannedFiles.length.toLocaleString()} files
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 font-mono">
                {savedFolderPaths.length > 0
                  ? `${savedFolderPaths.length} remembered folder${savedFolderPaths.length > 1 ? 's' : ''} · Organised by directory & category`
                  : 'Organised by folder directory, subpack hierarchy and musical categories'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onScanFolderClick}
              disabled={isScanning}
              className="hardware-button flex items-center gap-1.5 px-3 py-1.5 text-xs text-amber-400 rounded-xl font-mono uppercase tracking-wider transition shrink-0"
              title="Add more folders to your library (+)"
            >
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              <span>Add Folder</span>
            </button>
            {onRescanFolders && savedFolderPaths.length > 0 && (
              <button
                onClick={onRescanFolders}
                disabled={isScanning}
                className="hardware-button flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-amber-300 hover:text-amber-200 disabled:opacity-40 rounded-xl font-mono uppercase tracking-wider transition shrink-0"
                title="Re-check remembered folders for newly added MIDI files"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${isScanning ? 'animate-spin' : ''}`} />
                <span>Rescan</span>
              </button>
            )}
            {onClearLibrary && scannedFiles.length > 0 && (
              <button
                onClick={onClearLibrary}
                className="px-2.5 py-1.5 text-[11px] text-rose-300/90 hover:text-rose-200 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 rounded-xl font-mono uppercase tracking-wider transition shrink-0"
                title="Clear all remembered folders and scanned files from library"
              >
                Clear
              </button>
            )}
            <button
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1.5 hover:bg-slate-800 rounded-lg transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* View Switcher & Toolbar Bar */}
        <div className="p-3 bg-[#141620] border-b border-slate-800/80 flex flex-col gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* View Mode Tabs */}
            <div className="flex items-center gap-1 bg-[#0d0f17] p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => {
                  setViewMode('explorer');
                  setVisibleCount(60);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono transition font-semibold ${
                  viewMode === 'explorer'
                    ? 'bg-amber-500 text-black font-bold shadow-[0_2px_8px_rgba(245,158,11,0.4)]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span>Folders ({folderList.length})</span>
              </button>

              <button
                onClick={() => {
                  setViewMode('categories');
                  setVisibleCount(60);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono transition font-semibold ${
                  viewMode === 'categories'
                    ? 'bg-amber-500 text-black font-bold shadow-[0_2px_8px_rgba(245,158,11,0.4)]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>Categories</span>
              </button>

              <button
                onClick={() => {
                  setViewMode('favorites');
                  setVisibleCount(60);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono transition font-semibold ${
                  viewMode === 'favorites'
                    ? 'bg-amber-500 text-black font-bold shadow-[0_2px_8px_rgba(245,158,11,0.4)]'
                    : 'text-slate-400 hover:text-amber-300 hover:bg-slate-800/60'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${viewMode === 'favorites' ? 'fill-black text-black' : 'text-amber-400'}`} />
                <span>Favourites ({favoritesCount})</span>
              </button>

              <button
                onClick={() => {
                  setViewMode('all');
                  setVisibleCount(60);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono transition font-semibold ${
                  viewMode === 'all'
                    ? 'bg-amber-500 text-black font-bold shadow-[0_2px_8px_rgba(245,158,11,0.4)]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>All ({scannedFiles.length})</span>
              </button>
            </div>

            {/* Search, Sort & Random Controls */}
            <div className="flex items-center gap-2 flex-1 max-w-md">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-[#0d0f17] border border-slate-800 rounded-xl flex-1 focus-within:border-amber-500/50 transition">
                <Search className="w-4 h-4 text-slate-500 shrink-0" />
                <input
                  type="text"
                  placeholder="Search name, folder, tag or key..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleCount(60);
                  }}
                  className="w-full bg-transparent text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="text-slate-500 hover:text-slate-300"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Sort Dropdown */}
              <div className="flex items-center gap-1.5 bg-[#0d0f17] border border-slate-800 rounded-xl px-2 py-1.5 text-xs font-mono text-slate-300 shrink-0">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
                <select
                  value={sortOption}
                  onChange={(e) => setSortOption(e.target.value as SortOption)}
                  className="bg-transparent text-slate-200 font-mono text-xs focus:outline-none cursor-pointer"
                >
                  <option value="name-asc" className="bg-[#181a22]">Name (A-Z)</option>
                  <option value="name-desc" className="bg-[#181a22]">Name (Z-A)</option>
                  <option value="fav-first" className="bg-[#181a22]">Favourites First</option>
                  <option value="folder-asc" className="bg-[#181a22]">Folder Path</option>
                  <option value="size-desc" className="bg-[#181a22]">Size (Largest)</option>
                  <option value="size-asc" className="bg-[#181a22]">Size (Smallest)</option>
                </select>
              </div>

              {/* Random Pick in View */}
              <button
                onClick={handleRandomFromCurrentView}
                disabled={processedFiles.length === 0}
                className="hardware-button p-2 text-amber-400 hover:text-amber-300 rounded-xl transition disabled:opacity-40"
                title="Pick a random MIDI file from current view"
              >
                <Dices className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Filter Strip: Custom Tag, Key & BPM */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <div className="flex items-center gap-1.5 bg-[#0d0f17] border border-slate-800 rounded-lg px-2.5 py-1">
              <Tag className="w-3 h-3 text-sky-400" />
              <span className="text-slate-500">TAG:</span>
              <select
                value={selectedTag}
                onChange={(e) => {
                  setSelectedTag(e.target.value);
                  setVisibleCount(60);
                }}
                className="bg-transparent text-sky-300 font-semibold focus:outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-[#181a22]">All Tags</option>
                {allCustomTags.map((t) => (
                  <option key={t} value={t} className="bg-[#181a22]">{t}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 bg-[#0d0f17] border border-slate-800 rounded-lg px-2.5 py-1">
              <span className="text-slate-500">KEY:</span>
              <select
                value={selectedKeyFilter}
                onChange={(e) => {
                  setSelectedKeyFilter(e.target.value);
                  setVisibleCount(60);
                }}
                className="bg-transparent text-emerald-300 font-semibold focus:outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-[#181a22]">All Keys</option>
                <option value="MATCH_PROJECT" className="bg-[#181a22]">
                  Match Current Scale ({getNoteName(projectKeyRoot)})
                </option>
                {Array.from({ length: 12 }).map((_, i) => (
                  <option key={i} value={String(i)} className="bg-[#181a22]">
                    {getNoteName(i)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 bg-[#0d0f17] border border-slate-800 rounded-lg px-2.5 py-1">
              <span className="text-slate-500">BPM:</span>
              <select
                value={bpmFilter}
                onChange={(e) => {
                  setBpmFilter(e.target.value as BpmRangeFilter);
                  setVisibleCount(60);
                }}
                className="bg-transparent text-amber-300 font-semibold focus:outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-[#181a22]">All Tempos</option>
                <option value="MATCH_BPM" className="bg-[#181a22]">Near Project ({projectBpm} ±10)</option>
                <option value="LT_100" className="bg-[#181a22]">&lt; 100 BPM</option>
                <option value="100_120" className="bg-[#181a22]">100 – 120 BPM</option>
                <option value="120_135" className="bg-[#181a22]">121 – 135 BPM</option>
                <option value="GT_135" className="bg-[#181a22]">136+ BPM</option>
              </select>
            </div>

            {(selectedTag !== 'ALL' || selectedKeyFilter !== 'ALL' || bpmFilter !== 'ALL' || searchQuery) && (
              <button
                onClick={() => {
                  setSelectedTag('ALL');
                  setSelectedKeyFilter('ALL');
                  setBpmFilter('ALL');
                  setSearchQuery('');
                  setVisibleCount(60);
                }}
                className="px-2 py-1 text-[10px] text-rose-300 hover:text-rose-200 bg-rose-500/10 border border-rose-500/30 rounded-lg transition"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left Sidebar for Explorer & Category modes */}
          {viewMode === 'explorer' && (
            <div className="w-64 sm:w-72 bg-[#12141c] border-r border-slate-800/80 overflow-y-auto p-2 flex flex-col gap-1 shrink-0">
              <div className="px-3 py-1.5 text-[10px] font-mono font-bold uppercase text-slate-500 tracking-wider flex items-center justify-between">
                <span>Folders ({folderList.length})</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={onScanFolderClick}
                    className="flex items-center gap-1 text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 rounded-lg text-[9.5px] font-bold transition shadow-sm"
                    title="Add more folders to library (+)"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                  {selectedFolder !== 'ALL' && (
                    <button
                      onClick={() => setSelectedFolder('ALL')}
                      className="text-slate-400 hover:text-slate-200 text-[9px] hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <button
                onClick={() => {
                  setSelectedFolder('ALL');
                  setVisibleCount(60);
                }}
                className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-mono transition text-left ${
                  selectedFolder === 'ALL'
                    ? 'bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold'
                    : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2 truncate">
                  <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="truncate">All Folders</span>
                </div>
                <span className="text-[10px] bg-slate-800/80 px-1.5 py-0.5 rounded text-slate-400 font-mono">
                  {scannedFiles.length}
                </span>
              </button>

              <div className="my-1 border-t border-slate-800/60" />

              {folderList.map((f) => (
                <button
                  key={f.folderPath}
                  onClick={() => {
                    setSelectedFolder(f.folderPath);
                    setVisibleCount(60);
                  }}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-mono transition text-left group ${
                    selectedFolder === f.folderPath
                      ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold'
                      : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
                  }`}
                  title={f.folderPath}
                >
                  <div className="flex items-center gap-2 truncate min-w-0">
                    <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0 group-hover:scale-110 transition-transform" />
                    <span className="truncate">{f.folderName}</span>
                  </div>
                  <span className="text-[10px] text-slate-500 group-hover:text-slate-300 font-mono shrink-0 ml-1">
                    {f.fileIndexes.length}
                  </span>
                </button>
              ))}
            </div>
          )}

          {viewMode === 'categories' && (
            <div className="w-64 sm:w-72 bg-[#12141c] border-r border-slate-800/80 overflow-y-auto p-2 flex flex-col gap-1 shrink-0">
              <div className="px-3 py-1.5 text-[10px] font-mono font-bold uppercase text-slate-500 tracking-wider">
                Categories Tagged
              </div>

              <button
                onClick={() => {
                  setSelectedCategory('ALL');
                  setVisibleCount(60);
                }}
                className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-mono transition text-left ${
                  selectedCategory === 'ALL'
                    ? 'bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold'
                    : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2 truncate">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="truncate">All Categories</span>
                </div>
                <span className="text-[10px] bg-slate-800/80 px-1.5 py-0.5 rounded text-slate-400 font-mono">
                  {scannedFiles.length}
                </span>
              </button>

              <div className="my-1 border-t border-slate-800/60" />

              {categoryList.map((cat) => {
                const count = categoryMap[cat]?.length || 0;
                const isSelected = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => {
                      setSelectedCategory(cat);
                      setVisibleCount(60);
                    }}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-mono transition text-left group ${
                      isSelected
                        ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold'
                        : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      {renderCategoryIcon(cat, isSelected)}
                      <span className="truncate">{cat}</span>
                    </div>
                    <span className="text-[10px] text-slate-500 group-hover:text-slate-300 font-mono shrink-0 ml-1">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Right File List Pane */}
          <div className="flex-1 flex flex-col overflow-hidden bg-[#181a24]">
            {/* Folder / Category Breadcrumb */}
            <div className="px-4 py-2 bg-[#141620]/80 border-b border-slate-800/60 flex items-center justify-between text-xs font-mono text-slate-400">
              <div className="flex items-center gap-2 truncate">
                <span className="text-slate-500">View:</span>
                <span className="flex items-center gap-1.5 text-amber-400 font-semibold truncate">
                  {viewMode === 'explorer' ? (
                    <>
                      <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{selectedFolder === 'ALL' ? 'All Folders' : selectedFolder}</span>
                    </>
                  ) : viewMode === 'categories' ? (
                    <>
                      {selectedCategory === 'ALL' ? (
                        <Tag className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        renderCategoryIcon(selectedCategory, true)
                      )}
                      <span className="truncate">{selectedCategory === 'ALL' ? 'All Categories' : selectedCategory}</span>
                    </>
                  ) : viewMode === 'favorites' ? (
                    <>
                      <Star className="w-3.5 h-3.5 shrink-0 fill-amber-400" />
                      <span>Starred Favourites</span>
                    </>
                  ) : (
                    <>
                      <Layers className="w-3.5 h-3.5 shrink-0" />
                      <span>All Files</span>
                    </>
                  )}
                </span>
                <span className="text-slate-600">({processedFiles.length} items)</span>
              </div>

              {processedFiles.length > 0 && (
                <button
                  onClick={handleRandomFromCurrentView}
                  className="text-[10.5px] text-amber-400 hover:underline flex items-center gap-1 font-mono"
                >
                  <Dices className="w-3 h-3" />
                  <span>Random in this view</span>
                </button>
              )}
            </div>

            {/* Scrollable File List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {scannedFiles.length === 0 ? (
                <div className="p-12 text-center text-xs font-mono space-y-4 my-auto">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto shadow-lg">
                    <FolderSearch className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-slate-200 font-bold text-sm">No Scanned MIDI Files Loaded</p>
                    <p className="text-slate-400 text-xs max-w-md mx-auto">
                      Click <strong className="text-amber-400">"Scan Folder"</strong> above to scan your local computer's sample libraries and MIDI packs into MidiLens!
                    </p>
                  </div>
                  <button
                    onClick={onScanFolderClick}
                    className="px-5 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-extrabold text-xs font-mono rounded-xl shadow-lg transition"
                  >
                    Select Folder to Scan
                  </button>
                </div>
              ) : processedFiles.length === 0 ? (
                <div className="p-10 text-center text-xs font-mono space-y-3">
                  <Info className="w-8 h-8 text-amber-400/60 mx-auto" />
                  <p className="text-slate-300 font-semibold">
                    {viewMode === 'favorites' && favoritesCount === 0
                      ? 'No starred favourites yet. Click the ★ icon next to any MIDI file to bookmark it.'
                      : `No MIDI files matching your filters${searchQuery ? ` ("${searchQuery}")` : ''}.`}
                  </p>
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedFolder('ALL');
                      setSelectedCategory('ALL');
                      setSelectedTag('ALL');
                      setSelectedKeyFilter('ALL');
                      setBpmFilter('ALL');
                      if (viewMode === 'favorites') setViewMode('explorer');
                    }}
                    className="px-3.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 rounded-xl transition"
                  >
                    Clear Filters
                  </button>
                </div>
              ) : (
                <>
                  {processedFiles.slice(0, visibleCount).map((entry) => {
                    const savedMeta = libraryMeta[entry.fileKey];
                    const item = {
                      file: entry.file,
                      fileKey: entry.fileKey,
                      originalIndex: entry.originalIndex,
                      favorite: Boolean(savedMeta?.favorite),
                      tags: savedMeta?.tags || EMPTY_TAGS,
                      bpm: savedMeta?.bpm ?? entry.file.bpm ?? entry.inferredBpm,
                      keyLabel: savedMeta?.detectedKey ?? entry.inferredKeyLabel,
                      category: entry.category,
                      folderPath: entry.folderPath,
                    };
                    const isActive = activeFileIndex === item.originalIndex;
                    const isEditingTags = editingTagsKey === item.fileKey;
                    return (
                      <div
                        key={item.originalIndex}
                        className={`w-full rounded-xl text-left text-xs font-mono transition border ${
                          isActive
                            ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 shadow-[0_2px_10px_rgba(245,158,11,0.2)]'
                            : 'bg-[#131520]/80 hover:bg-amber-500/10 hover:border-amber-500/30 border-slate-800/80 text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between p-2.5 gap-2">
                          {/* Star / Favourite Toggle */}
                          {onToggleFavorite && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(item.fileKey);
                              }}
                              className={`p-1.5 rounded-lg transition shrink-0 ${
                                item.favorite
                                  ? 'text-amber-400 bg-amber-500/15 hover:bg-amber-500/25'
                                  : 'text-slate-600 hover:text-amber-300 hover:bg-slate-800/70'
                              }`}
                              title={item.favorite ? 'Remove from Favourites' : 'Star as Favourite'}
                            >
                              <Star className={`w-3.5 h-3.5 ${item.favorite ? 'fill-amber-400' : ''}`} />
                            </button>
                          )}

                          {/* Main Clickable File Info */}
                          <button
                            type="button"
                            onClick={() => onSelectFile(item.file, item.originalIndex)}
                            className="flex items-center gap-2.5 truncate min-w-0 flex-1 text-left group"
                          >
                            <div
                              className={`p-2 rounded-lg shrink-0 transition ${
                                isActive
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-slate-800/80 text-amber-400 group-hover:bg-amber-500/20'
                              }`}
                            >
                              <FileMusic className="w-4 h-4" />
                            </div>

                            <div className="truncate min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`font-bold truncate text-xs ${
                                    isActive
                                      ? 'text-amber-300'
                                      : 'text-slate-200 group-hover:text-amber-300'
                                  }`}
                                >
                                  {item.file.name}
                                </span>
                                {isActive && (
                                  <span className="text-[9px] bg-amber-500 text-slate-950 font-extrabold px-1.5 py-0.2 rounded shrink-0">
                                    LOADED
                                  </span>
                                )}
                                {item.keyLabel && (
                                  <span className="text-[9.5px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 px-1.5 py-0 rounded shrink-0">
                                    {item.keyLabel}
                                  </span>
                                )}
                                {item.bpm !== undefined && (
                                  <span className="text-[9.5px] bg-amber-500/10 text-amber-300 border border-amber-500/25 px-1.5 py-0 rounded shrink-0">
                                    {item.bpm} BPM
                                  </span>
                                )}
                                {item.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="text-[9px] bg-sky-500/15 text-sky-300 border border-sky-500/30 px-1.5 py-0 rounded shrink-0"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>

                              <div className="flex items-center gap-2 text-[10px] text-slate-500 truncate mt-0.5">
                                <span className="truncate text-slate-400">{item.folderPath}</span>
                                <span>•</span>
                                <span className="text-amber-400/80 font-semibold">{item.category}</span>
                              </div>
                            </div>
                          </button>

                          {/* Tag Editor Trigger & Size */}
                          <div className="flex items-center gap-2 shrink-0 text-[10px] text-slate-500 font-mono">
                            {onAddTag && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingTagsKey(isEditingTags ? null : item.fileKey);
                                  setNewTagInput('');
                                }}
                                className={`px-1.5 py-1 rounded-lg border transition flex items-center gap-1 ${
                                  isEditingTags
                                    ? 'bg-sky-500/20 text-sky-300 border-sky-400/50'
                                    : 'bg-slate-800/70 text-slate-400 border-slate-700/70 hover:text-sky-300 hover:border-sky-500/40'
                                }`}
                                title="Edit custom tags"
                              >
                                <Tag className="w-3 h-3" />
                                <span>+Tag</span>
                              </button>
                            )}
                            <span className="hidden sm:inline">{(item.file.sizeBytes / 1024).toFixed(1)} KB</span>
                            <button
                              type="button"
                              onClick={() => onSelectFile(item.file, item.originalIndex)}
                              className="p-1 rounded bg-slate-800/50 hover:bg-amber-500/20 hover:text-amber-400 transition"
                              title="Load file"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Inline Tag Picker */}
                        {isEditingTags && onAddTag && onRemoveTag && (
                          <div
                            className="px-3 pb-2.5 pt-1.5 border-t border-slate-800/80 flex flex-wrap items-center gap-1.5 bg-[#0f1119] rounded-b-xl"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {item.tags.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => onRemoveTag(item.fileKey, tag)}
                                className="flex items-center gap-1 px-2 py-0.5 text-[10px] bg-sky-500/20 text-sky-200 border border-sky-400/40 rounded hover:bg-rose-500/20 hover:text-rose-200 hover:border-rose-400/40 transition"
                                title="Click to remove tag"
                              >
                                <span>#{tag}</span>
                                <X className="w-2.5 h-2.5" />
                              </button>
                            ))}

                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const clean = newTagInput.trim();
                                if (clean) {
                                  onAddTag(item.fileKey, clean);
                                  setNewTagInput('');
                                }
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                value={newTagInput}
                                onChange={(e) => setNewTagInput(e.target.value)}
                                placeholder="Custom tag..."
                                className="w-24 px-2 py-0.5 text-[10px] bg-[#171a24] border border-slate-700 rounded text-slate-200 focus:outline-none focus:border-sky-400"
                              />
                              <button
                                type="submit"
                                className="px-1.5 py-0.5 text-[10px] bg-sky-500 text-slate-950 font-bold rounded hover:bg-sky-400 transition"
                              >
                                Add
                              </button>
                            </form>

                            <div className="flex flex-wrap items-center gap-1 ml-1">
                              {PRESET_CUSTOM_TAGS.filter((pt) => !item.tags.includes(pt)).map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => onAddTag(item.fileKey, preset)}
                                  className="px-1.5 py-0.5 text-[9.5px] bg-slate-800/80 hover:bg-sky-500/20 text-slate-400 hover:text-sky-300 rounded border border-slate-700/70 transition"
                                >
                                  +{preset}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {processedFiles.length > visibleCount && (
                    <div className="p-3 text-center border-t border-slate-800/80 bg-[#131520]/40 rounded-xl mt-3 flex flex-col sm:flex-row items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400">
                        Showing {visibleCount} of {processedFiles.length} items
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setVisibleCount((prev) => prev + 60)}
                          className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-400 font-mono text-xs font-semibold rounded-xl border border-slate-700 transition"
                        >
                          Show +60 More
                        </button>
                        <button
                          onClick={() => setVisibleCount(processedFiles.length)}
                          className="px-4 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-mono text-xs font-semibold rounded-xl border border-amber-500/40 transition"
                        >
                          Show All ({processedFiles.length})
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
