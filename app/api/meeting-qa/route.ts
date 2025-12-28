import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

export async function POST(request: NextRequest) {
  try {
    const { question, meetingId, transcripts } = await request.json();

    if (!question || !meetingId) {
      return NextResponse.json(
        { error: 'Question and meetingId are required' },
        { status: 400 }
      );
    }

    if (!transcripts || transcripts.length === 0) {
      return NextResponse.json({
        answer: 'No meeting transcript available yet. Please wait for some discussion to occur before asking questions.',
      });
    }

    // Get Gemini API key
    const geminiApiKey = process.env.GEMINI_API_KEY || process.env.NEXT_PUBLIC_GEMINI_API_KEY;
    
    if (!geminiApiKey) {
      // Fallback to simple QnA if Gemini is not configured
      return NextResponse.json({
        answer: generateSimpleAnswer(question, transcripts),
      });
    }

    // Format transcript for Gemini
    const transcriptText = transcripts
      .map((t: any, index: number) => {
        const timestamp = t.timestamp 
          ? new Date(t.timestamp).toLocaleTimeString() 
          : `[${index + 1}]`;
        return `[${timestamp}] ${t.speakerName || 'Speaker'}: ${t.text}`;
      })
      .join('\n');

    // Initialize Gemini
    const genAI = new GoogleGenerativeAI(geminiApiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

    // Create a comprehensive prompt
    const prompt = `You are an intelligent meeting assistant. Your job is to answer questions about a meeting transcript in a natural, conversational, and helpful way.

IMPORTANT RULES:
1. ONLY answer based on the meeting transcript provided below. Do NOT make up information.
2. If the question cannot be answered from the transcript, politely say so.
3. Be natural and conversational - avoid robotic responses.
4. Provide specific details when available (who said what, when, etc.).
5. Summarize key points when asked for summaries.
6. Be concise but informative.

MEETING TRANSCRIPT:
${transcriptText}

USER QUESTION: ${question}

Please provide a helpful, natural answer based ONLY on the transcript above. If the question cannot be answered from the transcript, politely explain that the information is not available in the meeting discussion.`;

    try {
      const result = await model.generateContent(prompt);
      const response = await result.response;
      const answer = response.text();

      return NextResponse.json({ answer });
    } catch (geminiError: any) {
      console.error('Gemini API error:', geminiError);
      
      // Check if it's a quota/rate limit error
      const isQuotaError = geminiError.status === 429 || 
                          geminiError.message?.includes('quota') ||
                          geminiError.message?.includes('rate limit') ||
                          geminiError.message?.includes('Too Many Requests');
      
      if (isQuotaError) {
        console.log('⚠️ Gemini API quota exceeded, falling back to simple QnA');
        // Fallback to simple QnA with a note
        const simpleAnswer = generateSimpleAnswer(question, transcripts);
        return NextResponse.json({ 
          answer: simpleAnswer,
          note: 'Note: Using basic QnA mode due to API quota limits. For enhanced AI responses, please check your Gemini API quota.'
        });
      }
      
      // For other errors, also fallback but log the error
      console.log('⚠️ Gemini API error, falling back to simple QnA:', geminiError.message);
      return NextResponse.json({
        answer: generateSimpleAnswer(question, transcripts),
      });
    }
  } catch (error) {
    console.error('QnA API error:', error);
    return NextResponse.json(
      { error: 'Failed to process question' },
      { status: 500 }
    );
  }
}

// Fallback simple QnA function
function generateSimpleAnswer(question: string, transcripts: any[]): string {
  const lowerQuestion = question.toLowerCase();
  const transcriptText = transcripts
    .map((t: any) => `${t.speakerName || 'Speaker'}: ${t.text}`)
    .join('\n');

  // Extract keywords from question
  const questionWords = lowerQuestion
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 2);

  // Find relevant transcripts
  const relevantTranscripts = transcripts.filter(transcript => {
    const lowerText = transcript.text.toLowerCase();
    return questionWords.some(word => lowerText.includes(word));
  });

  if (relevantTranscripts.length === 0) {
    // Handle "what has been discussed" or "what was discussed"
    if (lowerQuestion.includes('what') && (lowerQuestion.includes('discuss') || lowerQuestion.includes('discussion'))) {
      const speakerCount = new Set(transcripts.map(t => t.speakerName)).size;
      const questionCount = transcripts.filter(t => t.isQuestion).length;
      const actionCount = transcripts.filter(t => t.followUpRequired).length;
      const mainTopics = Array.from(new Set(transcripts.map(t => (t as any).topic).filter(Boolean))).slice(0, 5);
      
      // Get key discussion points from the actual transcript
      const keyPoints: string[] = [];
      transcripts.forEach((t, idx) => {
        if (t.text.length > 20 && idx < 10) {
          keyPoints.push(t.text);
        }
      });
      
      let answer = `The meeting involved ${speakerCount} participant(s) with ${transcripts.length} total utterances. `;
      
      if (keyPoints.length > 0) {
        answer += `Key discussion points include: ${keyPoints.slice(0, 3).join('; ')}. `;
      }
      
      if (mainTopics.length > 0) {
        answer += `Main topics covered: ${mainTopics.join(', ')}. `;
      }
      
      answer += `${questionCount} question(s) were asked, and ${actionCount} action item(s) were identified.`;
      
      return answer;
    }

    // Handle "what is the main thing" or "main discussion"
    if (lowerQuestion.includes('main') && (lowerQuestion.includes('thing') || lowerQuestion.includes('discussion') || lowerQuestion.includes('point'))) {
      // Get the main topics and key points
      const mainTopics = Array.from(new Set(transcripts.map(t => (t as any).topic).filter(Boolean))).slice(0, 3);
      const problems = transcripts.flatMap(t => (t as any).problems || []).slice(0, 2);
      const decisions = transcripts.flatMap(t => (t as any).decisions || []).slice(0, 2);
      const actionItems = transcripts.flatMap(t => (t as any).actionItemsData || []).slice(0, 2);
      
      let answer = 'The main discussion focused on: ';
      const points: string[] = [];
      
      if (mainTopics.length > 0) {
        points.push(`topics like ${mainTopics.join(', ')}`);
      }
      if (problems.length > 0) {
        points.push(`addressing problems such as "${problems[0]}"`);
      }
      if (decisions.length > 0) {
        points.push(`making decisions including "${decisions[0]}"`);
      }
      if (actionItems.length > 0) {
        points.push(`action items like "${actionItems[0].text}"`);
      }
      
      if (points.length > 0) {
        answer += points.join(', ') + '.';
      } else {
        // Fallback to actual transcript content
        const meaningfulTranscripts = transcripts.filter(t => t.text.length > 15).slice(0, 3);
        if (meaningfulTranscripts.length > 0) {
          answer = `The main discussion points were: ${meaningfulTranscripts.map(t => `"${t.text}"`).join('; ')}.`;
        } else {
          answer = 'The meeting covered various discussion points throughout the session.';
        }
      }
      
      return answer;
    }

    // Handle summary requests
    if (lowerQuestion.includes('summary') || lowerQuestion.includes('overview') || lowerQuestion.includes('brief')) {
      const speakerCount = new Set(transcripts.map(t => t.speakerName)).size;
      const questionCount = transcripts.filter(t => t.isQuestion).length;
      const actionCount = transcripts.filter(t => t.followUpRequired).length;
      const mainTopics = Array.from(new Set(transcripts.map(t => (t as any).topic).filter(Boolean))).slice(0, 5);
      
      return `Meeting Summary: ${speakerCount} participant(s) engaged in discussion with ${transcripts.length} total utterances. ${questionCount} question(s) were asked, and ${actionCount} action item(s) were identified. Main topics discussed: ${mainTopics.join(', ') || 'general discussion'}.`;
    }

    return 'I could not find specific information in the meeting transcript to answer your question. Please try asking about what was discussed, problems mentioned, decisions made, or action items.';
  }

  // Build answer from relevant transcripts
  if (lowerQuestion.includes('who said') || lowerQuestion.includes('who mention')) {
    const mentionedSpeakers = Array.from(new Set(relevantTranscripts.map(t => t.speakerName)));
    const quotes = relevantTranscripts.slice(0, 3).map(t => 
      `${t.speakerName}: "${t.text}"`
    );
    return `${mentionedSpeakers.join(' and ')} mentioned this. ${quotes.join(' ')}`;
  }

  // Default: return relevant information in a natural way
  const topRelevant = relevantTranscripts.slice(0, 5);
  const context = topRelevant.map(t => `${t.speakerName} mentioned: "${t.text}"`).join(' ');
  
  return `Based on the meeting discussion: ${context}`;
}
