import React, { useState, useEffect } from 'react';
import {
  View,
  Modal,
  Pressable,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  StyleSheet,
  SafeAreaView,
} from 'react-native';
import { useCardArtwork, usePosterFilter, useWatchState } from '@theia/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MediaItem, cinemeta, filterScreenCatalog, searchCatalog, SearchCatalog } from '@theia/core';

function SearchPoster({ media, onArtworkUnavailable }: {
  media: MediaItem;
  onArtworkUnavailable?: (media: MediaItem) => void;
}) {
  const artwork = useCardArtwork(media, onArtworkUnavailable);
  return artwork.url
    ? <Image key={artwork.url} source={{ uri: artwork.url }} onError={artwork.onError} style={styles.poster} />
    : <View style={styles.poster} />;
}

export default function HomeScreen() {
  const router = useRouter();
  const { history, favorites, settings } = useWatchState();
  const { animeQuery } = useLocalSearchParams<{ animeQuery?: string }>();
  const [query, setQuery] = useState(animeQuery ?? '');
  const [catalog, setCatalog] = useState<SearchCatalog>(animeQuery ? 'anime' : 'screen');
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState<{
    query: string; catalog: SearchCatalog; items: MediaItem[]; error?: boolean;
  }>();
  const current = search?.query === query && search.catalog === catalog ? search : undefined;
  const { items: searchResults, onArtworkUnavailable } = usePosterFilter(
    current?.items, settings.hideResultsWithoutPosters,
  );
  useEffect(() => {
    if (animeQuery) { setQuery(animeQuery); setCatalog('anime'); }
  }, [animeQuery]);
  const [popularMovies, setPopularMovies] = useState<MediaItem[]>([]);
  const [popularSeries, setPopularSeries] = useState<MediaItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const loading = query.trim() ? !current : loadingCatalog;

  useEffect(() => {
    let active = true;
    async function loadData() {
      setLoadingCatalog(true);
      const [movies, series] = await Promise.all([
        cinemeta.getPopular('movie', 0),
        cinemeta.getPopular('series', 0),
      ]).then(groups => Promise.all(groups.map(filterScreenCatalog)));
      if (!active) return;
      setPopularMovies(movies);
      setPopularSeries(series);
      setLoadingCatalog(false);
    }
    void loadData();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchCatalog(query, catalog, undefined, controller.signal).then(found => {
        if (!controller.signal.aborted) setSearch({ query, catalog, ...found });
      }, () => {
        if (!controller.signal.aborted) setSearch({ query, catalog, items: [], error: true });
      });
    }, 400);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, catalog]);

  const selectCatalog = (next: SearchCatalog) => {
    if (next !== catalog) setSearch(undefined);
    setCatalog(next);
    setMenuOpen(false);
  };

  const handleSelectMedia = (item: MediaItem, episodeId?: string) => {
    router.push({
      pathname: '/media/[id]',
      params: { id: item.id, item: JSON.stringify(item), episodeId },
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.logoBadge}>
          <Text style={styles.logoText}>T</Text>
        </View>
        <Text style={styles.headerTitle}>
          The<Text style={{ color: '#06b6d4' }}>ia</Text>
        </Text>
        <TouchableOpacity style={{ marginLeft: 'auto', padding: 8 }} onPress={() => router.push('/lists')} accessibilityRole="button">
          <Text style={{ color: '#67e8f9' }}>Lists</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push("/settings")} accessibilityRole="button"><Text style={{ color: "#67e8f9" }}>Settings</Text></TouchableOpacity>
      </View>

      {/* Search Input */}
      <View style={styles.searchContainer}>
        <TextInput
          style={styles.searchInput}
          placeholder={catalog === 'anime' ? 'Search anime…' : 'Search movies, shows...'}
          placeholderTextColor="#71717a"
          value={query}
          onChangeText={value => { setSearch(undefined); setQuery(value); }}
        />
        {query.length > 0 && (
          <TouchableOpacity accessibilityLabel="Clear search" onPress={() => { setSearch(undefined); setQuery(''); }}>
            <Text style={{ color: '#a1a1aa', fontSize: 16 }}>✕</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.catalogControl} accessibilityRole="button"
          accessibilityLabel="Search catalog" accessibilityState={{ expanded: menuOpen }}
          onPress={() => setMenuOpen(true)}>
          <Text style={styles.catalogLabel}>{catalog === 'anime' ? 'Anime' : 'Movies & TV'}</Text>
          <View style={styles.chevron} />
        </TouchableOpacity>
      </View>

      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <View style={styles.catalogOverlay}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close search catalog"
            onPress={() => setMenuOpen(false)} />
          <View style={styles.catalogMenu} accessibilityViewIsModal>
            {(['screen', 'anime'] as const).map(option => (
              <TouchableOpacity key={option} accessibilityRole="button" accessibilityState={{ selected: catalog === option }}
                style={styles.catalogOption} onPress={() => selectCatalog(option)}>
                <Text style={styles.catalogLabel}>{option === 'anime' ? 'Anime' : 'Movies & TV'}</Text>
                {option === catalog && <Text style={{ color: '#67e8f9' }}>✓</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>

      {loading && (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color="#06b6d4" />
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Search Results */}
        {query.trim().length > 0 && !loading && (
          <View>
            <Text style={styles.sectionTitle}>
              Results ({searchResults.length})
            </Text>
            {current?.error && <Text style={styles.catalogLabel}>Couldn’t reach the anime catalog. Try again shortly.</Text>}
            {!!current?.items.length && !searchResults.length &&
              <Text style={styles.catalogLabel}>No results with posters.</Text>}
            <View style={styles.grid}>
              {searchResults.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.card}
                  onPress={() => handleSelectMedia(item)}
                >
                  <SearchPoster media={item} onArtworkUnavailable={onArtworkUnavailable} />
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Discovery Sections */}
        {!query.trim() && (
          <>
            {history.length > 0 && <>
              <Text style={styles.sectionTitle}>Watch history</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.carousel}>
                {history.slice(0, 20).map(({ media, progress }) => (
                  <TouchableOpacity key={progress.episodeId || media.id} accessibilityRole="button"
                    style={styles.carouselCard} onPress={() => handleSelectMedia(media, progress.episodeId)}>
                    <Text style={styles.cardTitle} numberOfLines={2}>{media.title}</Text>
                    <Text style={styles.cardTitle}>
                      {progress.episodeId ? `S${progress.season} E${progress.episode} · ` : ''}
                      {progress.completed ? 'Watched' : `${Math.round(progress.percentage)}%`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </>}
            {favorites.length > 0 && <>
              <Text style={styles.sectionTitle}>Favorites</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.carousel}>
                {favorites.map(item => (
                  <TouchableOpacity key={item.id} accessibilityRole="button"
                    style={styles.carouselCard} onPress={() => handleSelectMedia(item)}>
                    <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </>}
            {/* Trending Movies */}
            <Text style={styles.sectionTitle}>🔥 Trending Movies</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.carousel}>
              {popularMovies.slice(0, 15).map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.carouselCard}
                  onPress={() => handleSelectMedia(item)}
                >
                  <Image
                    source={{ uri: item.poster || item.background }}
                    style={styles.carouselPoster}
                  />
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {/* Popular Series */}
            <Text style={[styles.sectionTitle, { marginTop: 24 }]}>📺 Popular Series</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.carousel}>
              {popularSeries.slice(0, 15).map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.carouselCard}
                  onPress={() => handleSelectMedia(item)}
                >
                  <Image
                    source={{ uri: item.poster || item.background }}
                    style={styles.carouselPoster}
                  />
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  logoBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#06b6d4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#000',
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#fff',
  },
  searchContainer: {
    marginHorizontal: 20,
    marginVertical: 10,
    backgroundColor: '#18181b',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#27272a',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    height: 46,
  },
  catalogControl: { flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 10, paddingLeft: 10,
    borderLeftWidth: 1, borderLeftColor: '#3f3f46', minHeight: 32 },
  catalogLabel: { color: '#c4c4ce', fontSize: 13, fontWeight: '600' },
  chevron: { width: 6, height: 6, borderBottomWidth: 1.5, borderRightWidth: 1.5, borderColor: '#a1a1aa',
    transform: [{ translateY: -2 }, { rotate: '45deg' }] },
  catalogOverlay: { flex: 1, backgroundColor: '#09090b70', alignItems: 'flex-end', paddingTop: 110, paddingRight: 20 },
  catalogMenu: { minWidth: 150, borderRadius: 12, backgroundColor: '#1c1c22', borderWidth: 1, borderColor: '#3f3f46' },
  catalogOption: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 },
  searchInput: {
    flex: 1,
    color: '#fff',
    fontSize: 15,
  },
  loader: {
    padding: 20,
    alignItems: 'center',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 12,
  },
  carousel: {
    marginHorizontal: -20,
    paddingHorizontal: 20,
  },
  carouselCard: {
    width: 140,
    marginRight: 14,
  },
  carouselPoster: {
    width: 140,
    height: 210,
    borderRadius: 12,
    backgroundColor: '#1c1c22',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    justifyContent: 'space-between',
  },
  card: {
    width: '47%',
    marginBottom: 14,
  },
  poster: {
    width: '100%',
    aspectRatio: 2 / 3,
    borderRadius: 12,
    backgroundColor: '#1c1c22',
  },
  cardTitle: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 6,
  },
});
