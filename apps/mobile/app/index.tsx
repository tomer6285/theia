import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  StyleSheet,
  SafeAreaView,
} from 'react-native';
import { colors, spectrum, useWatchState } from '@theia/ui';
import { useRouter } from 'expo-router';
import { MediaItem, cinemeta } from '@theia/core';

export default function HomeScreen() {
  const router = useRouter();
  const { history, favorites } = useWatchState();
  const [query, setQuery] = useState('');
  const [popularMovies, setPopularMovies] = useState<MediaItem[]>([]);
  const [popularSeries, setPopularSeries] = useState<MediaItem[]>([]);
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadData() {
      setLoading(true);
      const [movies, series] = await Promise.all([
        cinemeta.getPopular('movie', 0),
        cinemeta.getPopular('series', 0),
      ]);
      if (!active) return;
      setPopularMovies(movies);
      setPopularSeries(series);
      setLoading(false);
    }
    void loadData();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!query.trim()) {
      setSearchResults([]);
      setLoading(false);
      return;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      const res = await cinemeta.search(query);
      if (!active) return;
      setSearchResults(res);
      setLoading(false);
    }, 400);

    return () => { active = false; clearTimeout(timer); };
  }, [query]);

  const handleSelectMedia = (item: MediaItem, episodeId?: string) => {
    router.push({
      pathname: '/media/[id]',
      params: { id: item.id, item: JSON.stringify(item), episodeId },
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.masthead}>
        <View style={styles.header}>
          <View style={styles.tv} accessible={false}>
            <View style={styles.tvScreen}>
              {spectrum.map((color) => (
                <View key={color} style={[styles.tvBar, { backgroundColor: color }]} />
              ))}
            </View>
            <View style={styles.tvControls}>
              <View style={styles.tvDial} />
              <View style={styles.tvDial} />
            </View>
          </View>
          <Text accessibilityRole="header" style={styles.headerTitle}>Theia</Text>
          <View style={styles.headerActions}>
            <TouchableOpacity style={styles.headerButton} onPress={() => router.push('/lists')} accessibilityRole="button">
              <Text style={styles.headerLabel}>Lists</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.headerButton} onPress={() => router.push('/settings')} accessibilityRole="button">
              <Text style={styles.headerLabel}>Settings</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.searchContainer}>
          <TextInput
            style={styles.searchInput}
            accessibilityLabel="Search movies and shows"
            placeholder="Search movies and shows"
            placeholderTextColor={colors.text.muted}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <TouchableOpacity style={styles.clearSearch} accessibilityRole="button"
              accessibilityLabel="Clear search" onPress={() => setQuery('')}>
              <Text style={styles.clearSearchLabel}>✕</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {loading && (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color="#ffd739" />
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {/* Search Results */}
        {query.trim().length > 0 && !loading && (
          <View>
            <Text style={styles.sectionTitle}>
              Results ({searchResults.length})
            </Text>
            {searchResults.length === 0 && (
              <Text style={styles.searchHint}>No titles found. Try a different search.</Text>
            )}
            <View style={styles.grid}>
              {searchResults.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.card}
                  onPress={() => handleSelectMedia(item)}
                >
                  <Image
                    source={{ uri: item.poster || item.background }}
                    style={styles.poster}
                  />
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
    backgroundColor: '#130e20',
  },
  masthead: {
    backgroundColor: colors.accent.primary,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: colors.text.inverse,
  },
  headerActions: { marginLeft: 'auto', flexDirection: 'row', flexWrap: 'wrap' },
  headerButton: { minWidth: 44, minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  headerLabel: { color: colors.text.inverse, fontWeight: '700' },
  tv: {
    width: 42,
    height: 30,
    flexDirection: 'row',
    borderRadius: 7,
    backgroundColor: colors.bg.surface,
    padding: 4,
    gap: 3,
  },
  tvScreen: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: 7,
    overflow: 'hidden',
  },
  tvBar: { flex: 1 },
  tvControls: { justifyContent: 'center', gap: 3 },
  tvDial: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.accent.primary },
  searchContainer: {
    backgroundColor: colors.bg.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#49375c',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    minHeight: 48,
  },
  clearSearch: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  clearSearchLabel: { color: colors.text.primary, fontSize: 16 },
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
    paddingTop: 18,
    paddingBottom: 40,
  },
  searchHint: { color: colors.text.secondary, marginBottom: 12 },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.accent.primary,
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
    backgroundColor: '#2d2042',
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
    backgroundColor: '#2d2042',
  },
  cardTitle: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 6,
  },
});
